// Auditoría de P4 vista desde el panel: contrato de GET /informe/v1/{creador}
// (docs/auditoria/informe-contrato.md, versión 1.0). Funciones puras, sin red: se prueban en Vitest.
//
// Reglas del contrato que aplica el panel:
//   * Solo con el JWT del titular. Nunca x-eco-ingesta-key ni modo=simulado (403 con JWT).
//   * Recorrer las páginas hasta que siguiente_cursor sea null; el cursor es opaco.
//   * Mostrar siempre `resumen` y `limites[]` completos.
//   * 404 informe_no_disponible → «Aún no hay informe de auditoría».
//   * El informe nunca trae el canario; el panel tampoco lo pide (lib/columnas.ts).

export const NIVELES = ["evidencia", "indicio", "sin_hallazgos", "invalido", "no_evaluado"] as const;
export type Nivel = (typeof NIVELES)[number];

/** Textos de informe-contrato.md §4.2, para el titular. */
export const NIVEL: Record<Nivel, { etiqueta: string; descripcion: string }> = {
  evidencia: {
    etiqueta: "Evidencia",
    descripcion:
      "El modelo reprodujo la marca de tu obra y la prueba estadística lo confirma, con controles limpios. Sirve como base de negociación, no como garantía legal.",
  },
  indicio: {
    etiqueta: "Indicio",
    descripcion: "Hubo señal, pero no alcanza el umbral estadístico. Conviene seguirla en los próximos meses.",
  },
  sin_hallazgos: {
    etiqueta: "Sin hallazgos",
    descripcion: "No se encontró reproducción. No significa que no hayan usado tu obra.",
  },
  invalido: {
    etiqueta: "Inválido",
    descripcion: "Un control de ese modelo falló este mes: su resultado no cuenta ni a favor ni en contra.",
  },
  no_evaluado: {
    etiqueta: "No evaluado",
    descripcion: "La corrida terminó antes de probar este par (obra, modelo).",
  },
};

export function esNivel(valor: unknown): valor is Nivel {
  return typeof valor === "string" && (NIVELES as readonly string[]).includes(valor);
}

export const ESTADO_CORRIDA: Record<string, string> = {
  completada: "Completada",
  parcial: "Parcial: algunos pares no se evaluaron",
  abortada_presupuesto: "Detenida por presupuesto: algunos pares no se evaluaron",
};

export interface ResultadoInforme {
  obra_id: string;
  titulo: string;
  modelo: string;
  prueba: string;
  nivel: string;
  p_crudo: number | null;
  p_ajustado: number | null;
  canario_detectado: boolean;
}

export interface Informe {
  periodo: string | null;
  modo: string;
  rotulo: string | null;
  auditoria_activa: boolean;
  idioma: string;
  estado_corrida: string | null;
  modelos_sondeados: string[];
  obras_auditadas: number;
  detecciones: number;
  alfa: number;
  correccion: string;
  controles: {
    negativos_total: number;
    negativos_con_deteccion: number;
    positivos_total: number;
    positivos_detectados: number;
    modelos_invalidos: string[];
  } | null;
  cobertura: { obras_elegibles: number; obras_auditadas: number } | null;
  resultados: ResultadoInforme[];
  pagina: { limite: number; total_resultados: number; siguiente_cursor: string | null };
  resumen: string;
  limites: string[];
  version_metodologia: string;
  generado_en: string;
}

// ---------------------------------------------------------------------------------------------
// Parámetros
// ---------------------------------------------------------------------------------------------

/** `mes` del buscador (AAAA-MM, mes 01-12). Cualquier otra cosa se ignora: se pide el más reciente. */
export function leerMes(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(valor) ? valor : null;
}

/** Resultados por página al pedir el informe (máximo del contrato: 200). */
export const LIMITE_POR_PAGINA = 200;
/** Tope de páginas que recorre el panel (10 × 200 = 2000 pares obra-modelo). */
export const MAXIMO_PAGINAS = 10;

export function urlInforme(base: string, creadorId: string, opciones: { mes?: string | null; cursor?: string | null }): string {
  const url = new URL(`${base.replace(/\/+$/, "")}/functions/v1/informe/v1/${encodeURIComponent(creadorId)}`);
  url.searchParams.set("limite", String(LIMITE_POR_PAGINA));
  if (opciones.mes) url.searchParams.set("mes", opciones.mes);
  if (opciones.cursor) url.searchParams.set("cursor", opciones.cursor);
  return url.toString();
}

// ---------------------------------------------------------------------------------------------
// Respuesta
// ---------------------------------------------------------------------------------------------

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const esTexto = (v: unknown): v is string => typeof v === "string";
const esNumero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numeroONulo = (v: unknown): number | null => (esNumero(v) ? v : null);
const textos = (v: unknown): string[] => (Array.isArray(v) ? v.filter(esTexto) : []);

/**
 * Valida y normaliza el JSON de un 200. Devuelve null si no tiene la forma mínima del contrato
 * (resumen, límites, resultados y página). Copia solo los campos conocidos: si el servidor agregara
 * algo en el futuro, no llega al navegador sin revisarlo.
 */
export function leerInforme(json: unknown): Informe | null {
  if (!esObjeto(json)) return null;
  const pagina = json.pagina;
  if (!esTexto(json.resumen) || !Array.isArray(json.limites) || !Array.isArray(json.resultados) || !esObjeto(pagina)) {
    return null;
  }

  const resultados: ResultadoInforme[] = [];
  for (const r of json.resultados) {
    if (!esObjeto(r) || !esTexto(r.obra_id) || !esTexto(r.modelo)) continue;
    resultados.push({
      obra_id: r.obra_id,
      titulo: esTexto(r.titulo) ? r.titulo : "(sin título)",
      modelo: r.modelo,
      prueba: esTexto(r.prueba) ? r.prueba : "exacta",
      nivel: esTexto(r.nivel) ? r.nivel : "no_evaluado",
      p_crudo: numeroONulo(r.p_crudo),
      p_ajustado: numeroONulo(r.p_ajustado),
      canario_detectado: r.canario_detectado === true,
    });
  }

  const c = json.controles;
  const cob = json.cobertura;
  return {
    periodo: esTexto(json.periodo) ? json.periodo : null,
    modo: esTexto(json.modo) ? json.modo : "real",
    rotulo: esTexto(json.rotulo) ? json.rotulo : null,
    auditoria_activa: json.auditoria_activa === true,
    idioma: esTexto(json.idioma) ? json.idioma : "es",
    estado_corrida: esTexto(json.estado_corrida) ? json.estado_corrida : null,
    modelos_sondeados: textos(json.modelos_sondeados),
    obras_auditadas: esNumero(json.obras_auditadas) ? json.obras_auditadas : 0,
    detecciones: esNumero(json.detecciones) ? json.detecciones : 0,
    alfa: esNumero(json.alfa) ? json.alfa : esNumero(json.umbral) ? json.umbral : 0.01,
    correccion: esTexto(json.correccion) ? json.correccion : "holm",
    controles: esObjeto(c)
      ? {
          negativos_total: numeroONulo(c.negativos_total) ?? 0,
          negativos_con_deteccion: numeroONulo(c.negativos_con_deteccion) ?? 0,
          positivos_total: numeroONulo(c.positivos_total) ?? 0,
          positivos_detectados: numeroONulo(c.positivos_detectados) ?? 0,
          modelos_invalidos: textos(c.modelos_invalidos),
        }
      : null,
    cobertura: esObjeto(cob)
      ? { obras_elegibles: numeroONulo(cob.obras_elegibles) ?? 0, obras_auditadas: numeroONulo(cob.obras_auditadas) ?? 0 }
      : null,
    resultados,
    pagina: {
      limite: numeroONulo(pagina.limite) ?? resultados.length,
      total_resultados: numeroONulo(pagina.total_resultados) ?? resultados.length,
      siguiente_cursor: esTexto(pagina.siguiente_cursor) && pagina.siguiente_cursor !== "" ? pagina.siguiente_cursor : null,
    },
    resumen: json.resumen,
    limites: textos(json.limites),
    version_metodologia: esTexto(json.version_metodologia) ? json.version_metodologia : "—",
    generado_en: esTexto(json.generado_en) ? json.generado_en : "",
  };
}

/** Une las páginas: los totales vienen de la primera (valen para todo el conjunto, §6). */
export function unirPaginas(paginas: Informe[]): Informe {
  const [primera, ...resto] = paginas;
  return {
    ...primera,
    resultados: [primera, ...resto].flatMap((p) => p.resultados),
    pagina: { ...primera.pagina, siguiente_cursor: paginas[paginas.length - 1].pagina.siguiente_cursor },
  };
}

export type FalloInforme =
  | { tipo: "sin_informe" }
  | { tipo: "sesion" }
  | { tipo: "parametro" }
  | { tipo: "no_disponible" };

/** Traduce un error de /informe (§7) a lo que ve el titular. Nunca muestra el mensaje del servidor. */
export function interpretarFalloInforme(status: number, cuerpo: unknown): FalloInforme {
  const codigo = esObjeto(cuerpo) && esObjeto(cuerpo.error) && esTexto(cuerpo.error.codigo) ? cuerpo.error.codigo : null;
  if (status === 404 && codigo === "informe_no_disponible") return { tipo: "sin_informe" };
  if (status === 401) return { tipo: "sesion" };
  if (status === 400 && codigo === "parametro_invalido") return { tipo: "parametro" };
  return { tipo: "no_disponible" };
}

export const MENSAJE_FALLO: Record<FalloInforme["tipo"], string> = {
  sin_informe: "Aún no hay informe de auditoría",
  sesion: "Tu sesión expiró. Vuelve a iniciar sesión para ver el informe.",
  parametro: "No pudimos leer ese informe. Prueba con otro mes o vuelve a la vista más reciente.",
  no_disponible: "El informe de auditoría no está disponible por ahora. Intenta más tarde.",
};

// ---------------------------------------------------------------------------------------------
// Presentación
// ---------------------------------------------------------------------------------------------

/**
 * p-valor legible. Puede ser del orden de 1e-300 (§4.1), así que debajo de 0.001 se usa notación
 * científica: 3.2 × 10⁻⁸. null (no evaluado) → «—».
 */
export function formatearP(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return "—";
  if (p === 0) return "0";
  if (p >= 0.001) return String(Number(p.toPrecision(3)));
  const [mantisa, exponente] = p.toExponential(1).split("e");
  return `${mantisa} × 10${superindice(Number(exponente))}`;
}

const SUPER: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
function superindice(n: number): string {
  return String(n).split("").map((c) => SUPER[c] ?? c).join("");
}

export interface ObraAuditada {
  obra_id: string;
  titulo: string;
  /** El nivel más serio entre sus modelos (evidencia > indicio > …). */
  peor: string;
  resultados: ResultadoInforme[];
}

const GRAVEDAD: Record<string, number> = { evidencia: 0, indicio: 1, invalido: 2, no_evaluado: 3, sin_hallazgos: 4 };
const gravedad = (n: string) => GRAVEDAD[n] ?? 5;

/** Agrupa los pares por obra, con las obras con hallazgos primero. Conserva el orden dentro de cada obra. */
export function agruparPorObra(resultados: ResultadoInforme[]): ObraAuditada[] {
  const mapa = new Map<string, ObraAuditada>();
  for (const r of resultados) {
    const obra = mapa.get(r.obra_id) ?? { obra_id: r.obra_id, titulo: r.titulo, peor: r.nivel, resultados: [] };
    obra.resultados.push(r);
    if (gravedad(r.nivel) < gravedad(obra.peor)) obra.peor = r.nivel;
    mapa.set(r.obra_id, obra);
  }
  return [...mapa.values()].sort((a, b) => gravedad(a.peor) - gravedad(b.peor) || a.titulo.localeCompare(b.titulo, "es"));
}

/** «2026-12» → «diciembre de 2026». */
export function nombrePeriodo(periodo: string | null): string {
  if (!periodo || !leerMes(periodo)) return "—";
  const [a, m] = periodo.split("-").map(Number);
  return new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(a, m - 1, 1)));
}

// ---------------------------------------------------------------------------------------------
// Aviso de consentimiento: texto de docs/auditoria/privacidad.md §7 (P4), tal cual.
// Es un BORRADOR pendiente de revisión legal (D1/D5): el panel lo muestra con esa etiqueta.
// Si P4 cambia el texto, se actualiza aquí.
// ---------------------------------------------------------------------------------------------
export const AVISO_BORRADOR = "Borrador. Requiere revisión legal. No usar con titulares reales.";

export const AVISO_CONSENTIMIENTO = [
  "Al activar la auditoría, ECO añade una marca única (un «canario») a la copia de tus obras que entrega a los compradores por su API. Tu archivo original y su huella digital no cambian.",
  "Cada mes ECO consulta algunos modelos de inteligencia artificial de terceros para ver si reproducen esa marca. Para eso les envía el título de tus obras y, solo en las obras de uso libre, un fragmento de hasta 400 caracteres. No les enviamos tu nombre ni tu correo. Los proveedores que usamos se comprometen a no entrenar con esos datos.",
  "Guardamos las respuestas de los modelos 90 días y después solo una huella.",
  "Puedes desactivar la auditoría cuando quieras: dejamos de consultar tus obras y retiramos las marcas.",
  "El resultado es una prueba estadística y una base de negociación, no una garantía de resultado legal; que no encontremos nada no prueba que no hayan usado tu obra.",
] as const;

/** Meses que ofrece la lista desplegable: el actual y los `cantidad - 1` anteriores (AAAA-MM), del más nuevo al más viejo. */
export function mesesRecientes(mesActual: string, cantidad = 12): string[] {
  const meses: string[] = [];
  let [a, m] = mesActual.split("-").map(Number);
  for (let i = 0; i < cantidad; i++) {
    meses.push(`${a}-${String(m).padStart(2, "0")}`);
    if (--m === 0) { m = 12; a--; }
  }
  return meses;
}
