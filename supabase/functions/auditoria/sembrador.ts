// Sembrador de canarios (design §7.2 y §7.3). La lógica atómica vive en SQL
// (migración 20261210000450_auditoria_siembra.sql); aquí solo se arma el contenido nuevo, se calcula
// el embedding con la función inyectada y se llaman las funciones auditoria_siembra_* y
// auditoria_retiro_*.
//
// En producción: rpc = rpcSupabase(cliente service_role) y embeber = embeber de _shared/embeddings.ts.
// En pruebas: rpc sobre postgres y un embedding determinista.

/** Calcula el embedding (384 dimensiones, gte-small) de un texto. */
export type FuncionEmbedding = (texto: string) => Promise<number[]>;

/** Llama a una función SQL que devuelve filas. */
export type LlamarRpc = (
  funcion: string,
  argumentos: Record<string, unknown>,
) => Promise<Record<string, unknown>[]>;

export const DIMENSIONES_EMBEDDING = 384;

export interface DatosCanario {
  /** Anclaje + secreto formateado (canarios.ts, textoCanario). */
  textoCanario: string;
  /** Secreto sin formato (16 símbolos). Debe aparecer formateado dentro de textoCanario. */
  secreto: string;
  entropiaBits: number;
  idioma: string;
}

export type EstadoSiembra = "sembrado" | "existente" | "omitida" | "contenido_modificado";

export interface ResultadoSiembra {
  estado: EstadoSiembra;
  canarioId: string | null;
  fragmentoId: number | null;
  /** Texto del canario activo de la obra (puede ser uno anterior si estado = existente). */
  textoCanario: string | null;
  /** Motivo de una obra omitida: obra_inexistente, obra_no_texto, obra_no_lista, sin_fragmentos, canario_ajeno. */
  motivo: string | null;
  /** true si el embedding falló y el fragmento quedó con embedding null (lo recalcula /obras/reindexar). */
  embeddingPendiente: boolean;
  /** true si se completó un intento anterior que había quedado a medias. */
  reanudado: boolean;
}

export type EstadoRetiro = "retirado" | "sin_canario" | "contenido_modificado";

export interface ResultadoRetiro {
  estado: EstadoRetiro;
  canarioId: string | null;
  embeddingPendiente: boolean;
}

export interface SembradorCanario {
  sembrar(obraId: string, datos: DatosCanario): Promise<ResultadoSiembra>;
  retirar(obraId: string): Promise<ResultadoRetiro>;
}

/** Formato que acepta pgvector: "[0.1,0.2,...]". Rechaza vectores de otra dimensión o no finitos. */
export function comoVectorPg(vector: number[]): string {
  if (vector.length !== DIMENSIONES_EMBEDDING) {
    throw new Error(`embedding de ${vector.length} dimensiones; se esperaban ${DIMENSIONES_EMBEDDING}`);
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new Error("embedding con valores no finitos");
    }
  }
  return JSON.stringify(vector);
}

/** Calcula el embedding; si falla devuelve null para que el fragmento quede pendiente de reindexar. */
async function embeberONulo(embeber: FuncionEmbedding, texto: string): Promise<string | null> {
  try {
    return comoVectorPg(await embeber(texto));
  } catch {
    return null;
  }
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" ? valor : null;
}

function numeroONulo(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function validarDatos(datos: DatosCanario): void {
  const limpio = datos.textoCanario.replaceAll("-", "");
  if (datos.secreto.length === 0 || limpio.indexOf(datos.secreto) < 0) {
    throw new Error("el texto del canario no contiene el secreto");
  }
  if (!(datos.entropiaBits >= 64)) {
    throw new Error("la entropía del secreto debe ser de al menos 64 bits");
  }
}

/** Siembra en la copia servida: anexa el canario a un fragmento existente y regenera su embedding. */
export class SembradorFragmentos implements SembradorCanario {
  constructor(private rpc: LlamarRpc, private embeber: FuncionEmbedding) {}

  async sembrar(obraId: string, datos: DatosCanario): Promise<ResultadoSiembra> {
    validarDatos(datos);
    const filas = await this.rpc("auditoria_siembra_preparar", {
      p_obra_id: obraId,
      p_texto_canario: datos.textoCanario,
      p_secreto: datos.secreto,
      p_entropia_bits: datos.entropiaBits,
      p_idioma: datos.idioma,
    });
    const p = filas[0];
    const estado = texto(p.estado);
    const base: ResultadoSiembra = {
      estado: "omitida",
      canarioId: texto(p.canario_id),
      fragmentoId: numeroONulo(p.fragmento_id),
      textoCanario: texto(p.texto_canario),
      motivo: texto(p.motivo),
      embeddingPendiente: false,
      reanudado: false,
    };
    if (estado === "omitida") return base;
    if (estado === "existente") return { ...base, estado: "existente" };
    if (estado !== "nuevo" && estado !== "pendiente") {
      throw new Error(`auditoria_siembra_preparar devolvio un estado desconocido: ${estado}`);
    }

    const contenidoActual = texto(p.contenido) ?? "";
    const sufijo = texto(p.sufijo) ?? "";
    // Si un intento anterior ya escribió el fragmento, el contenido actual ya termina en el sufijo.
    const yaEscrito = estado === "pendiente" && sufijo.length > 0 && contenidoActual.endsWith(sufijo);
    const contenidoNuevo = yaEscrito ? contenidoActual : contenidoActual + sufijo;
    const vector = await embeberONulo(this.embeber, contenidoNuevo);

    const aplicadas = await this.rpc("auditoria_siembra_aplicar", {
      p_canario_id: base.canarioId,
      p_contenido_nuevo: contenidoNuevo,
      p_embedding: vector,
    });
    const a = aplicadas[0];
    const estadoAplicar = texto(a.estado);
    if (estadoAplicar === "contenido_modificado" || estadoAplicar === "fragmento_borrado") {
      return { ...base, estado: "contenido_modificado", motivo: estadoAplicar };
    }
    if (estadoAplicar !== "sembrado" && estadoAplicar !== "ya_sembrado") {
      throw new Error(`auditoria_siembra_aplicar devolvio un estado desconocido: ${estadoAplicar}`);
    }
    return {
      ...base,
      estado: "sembrado",
      embeddingPendiente: a.embedding_pendiente === true,
      reanudado: estado === "pendiente",
    };
  }

  async retirar(obraId: string): Promise<ResultadoRetiro> {
    const filas = await this.rpc("auditoria_retiro_preparar", { p_obra_id: obraId });
    const p = filas[0];
    const estado = texto(p.estado);
    const canarioId = texto(p.canario_id);
    if (estado === "sin_canario") {
      return { estado: "sin_canario", canarioId: null, embeddingPendiente: false };
    }
    if (estado === "contenido_modificado") return { estado, canarioId, embeddingPendiente: false };

    let restaurado: string | null = null;
    let vector: string | null = null;
    if (estado === "listo") {
      restaurado = texto(p.contenido_restaurado);
      vector = await embeberONulo(this.embeber, restaurado ?? "");
    } else if (estado !== "sin_fragmento") {
      throw new Error(`auditoria_retiro_preparar devolvio un estado desconocido: ${estado}`);
    }
    const aplicadas = await this.rpc("auditoria_retiro_aplicar", {
      p_canario_id: canarioId,
      p_contenido_restaurado: restaurado,
      p_embedding: vector,
    });
    const a = aplicadas[0];
    const estadoAplicar = texto(a.estado);
    if (estadoAplicar === "contenido_modificado") {
      return { estado: "contenido_modificado", canarioId, embeddingPendiente: false };
    }
    return { estado: "retirado", canarioId, embeddingPendiente: a.embedding_pendiente === true };
  }
}

/** Siembra simulada: registra el canario sin escribir en fragmentos ni en obras. Solo corridas simulado. */
export class SembradorSimulado implements SembradorCanario {
  constructor(private rpc: LlamarRpc) {}

  async sembrar(obraId: string, datos: DatosCanario): Promise<ResultadoSiembra> {
    validarDatos(datos);
    const filas = await this.rpc("auditoria_siembra_simulada", {
      p_obra_id: obraId,
      p_texto_canario: datos.textoCanario,
      p_secreto: datos.secreto,
      p_entropia_bits: datos.entropiaBits,
      p_idioma: datos.idioma,
    });
    const p = filas[0];
    const estado = texto(p.estado);
    const resultado: ResultadoSiembra = {
      estado: "omitida",
      canarioId: texto(p.canario_id),
      fragmentoId: null,
      textoCanario: texto(p.texto_canario),
      motivo: texto(p.motivo),
      embeddingPendiente: false,
      reanudado: false,
    };
    if (estado === "nuevo") return { ...resultado, estado: "sembrado" };
    if (estado === "existente") return { ...resultado, estado: "existente" };
    return resultado;
  }

  async retirar(obraId: string): Promise<ResultadoRetiro> {
    // El retiro es el mismo: para un canario simulado no hay fragmento que restaurar.
    const filas = await this.rpc("auditoria_retiro_preparar", { p_obra_id: obraId });
    const p = filas[0];
    const canarioId = texto(p.canario_id);
    if (p.estado === "sin_canario") {
      return { estado: "sin_canario", canarioId: null, embeddingPendiente: false };
    }
    if (p.estado !== "sin_fragmento") {
      throw new Error("SembradorSimulado solo retira canarios sin fragmento");
    }
    await this.rpc("auditoria_retiro_aplicar", {
      p_canario_id: canarioId,
      p_contenido_restaurado: null,
      p_embedding: null,
    });
    return { estado: "retirado", canarioId, embeddingPendiente: false };
  }
}

/**
 * Modo `publicado` [EXTENSION] (design §7.3; R1.13): registra el canario y escribe `obras.canario`, sin tocar
 * `fragmentos`. El titular lo publica por su cuenta con la nota de `GET /auditoria/canarios/nota/{obra}`.
 * El retiro es el del simulado: no hay fragmento que restaurar y `auditoria_retiro_aplicar` limpia `obras.canario`.
 */
export class SembradorPublicado extends SembradorSimulado {
  constructor(private rpcPublicado: LlamarRpc) {
    super(rpcPublicado);
  }

  override async sembrar(obraId: string, datos: DatosCanario): Promise<ResultadoSiembra> {
    validarDatos(datos);
    const filas = await this.rpcPublicado("auditoria_siembra_publicada", {
      p_obra_id: obraId,
      p_texto_canario: datos.textoCanario,
      p_secreto: datos.secreto,
      p_entropia_bits: datos.entropiaBits,
      p_idioma: datos.idioma,
    });
    const p = filas[0];
    const estado = texto(p.estado);
    const resultado: ResultadoSiembra = {
      estado: "omitida",
      canarioId: texto(p.canario_id),
      fragmentoId: null,
      textoCanario: texto(p.texto_canario),
      motivo: texto(p.motivo),
      embeddingPendiente: false,
      reanudado: false,
    };
    if (estado === "nuevo") return { ...resultado, estado: "sembrado" };
    if (estado === "existente") return { ...resultado, estado: "existente" };
    return resultado;
  }
}

/** Adaptador de LlamarRpc sobre supabase-js (cliente con service_role). */
export function rpcSupabase(cliente: {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
}): LlamarRpc {
  return async (funcion, argumentos) => {
    const { data, error } = await cliente.rpc(funcion, argumentos);
    if (error) throw new Error(`${funcion}: ${error.message}`);
    if (Array.isArray(data)) return data as Record<string, unknown>[];
    return data === null ? [] : [data as Record<string, unknown>];
  };
}
