// =====================================================================
// ECO · Lógica pura del semáforo de /consulta  (dueño: Persona 2)
//
// No toca la base de datos ni la red: recibe lo que devolvió
// buscar_fragmentos y decide si se responde (200) o se pide pago (402),
// cuánto se cobra y qué filas se escriben en `consultas`.
// Así se puede probar con `deno test` sin Supabase.
//
// Reglas acordadas:
//   * Se cobra precio_por_consulta UNA vez por obra de pago por solicitud
//     (no por fragmento).
//   * Si hay obras de pago y no se aceptó el pago (o precio_maximo no
//     alcanza): 402 con el precio total y los fragmentos LIBRES ya incluidos.
//   * Se guarda UNA fila por obra usada (con su primer fragmento).
//   * En un 402 las obras de pago se registran como pago_requerido,
//     pagada = false; la Persona 3 solo suma respondida + pagada = true.
//   * Las obras prohibidas nunca llegan aquí: buscar_fragmentos las excluye.
// =====================================================================

/** Una fila de lo que devuelve la función SQL buscar_fragmentos. */
export interface FragmentoBuscado {
  fragmento_id: number;
  obra_id: string;
  creador_id: string;
  autor: string;
  titulo: string;
  url_origen: string | null;
  contenido: string;
  regla: "libre" | "de_pago" | "prohibido";
  precio_por_consulta: number | string; // numeric de Postgres puede llegar como texto
  similitud: number | null;
  puntaje: number;
}

/** Lo que /consulta expone de cada fragmento (FragmentoConAtribucion en openapi.yaml). */
export interface FragmentoConAtribucion {
  fragmento_id: number;
  obra_id: string;
  autor: string;
  titulo: string;
  url_origen: string | null;
  contenido: string;
  regla: "libre" | "de_pago";
  precio_por_consulta: number;
  similitud: number | null;
  atribucion: string;
}

export interface ObraDePago {
  obra_id: string;
  titulo: string;
  autor: string;
  precio: number;
}

/** Fila para insertar en la tabla `consultas` (sin los campos comunes). */
export interface FilaConsulta {
  obra_id: string | null;
  fragmento_id: number | null;
  resultado: "respondida" | "pago_requerido" | "prohibida";
  costo: number;
  pagada: boolean;
}

export type Decision =
  | {
    tipo: "respondida";
    fragmentos: FragmentoConAtribucion[];
    costo_total: number;
    filas: FilaConsulta[];
  }
  | {
    tipo: "pago_requerido";
    fragmentos_libres: FragmentoConAtribucion[];
    precio: number;
    obras_de_pago: ObraDePago[];
    filas: FilaConsulta[];
  };

export interface OpcionesPago {
  aceptar_pago: boolean;
  precio_maximo: number | null;
}

/** Redondea a 4 decimales, igual que numeric(10,4) en la base. */
export const redondear4 = (x: number) => Math.round(x * 10000) / 10000;

function conAtribucion(f: FragmentoBuscado): FragmentoConAtribucion {
  return {
    fragmento_id: f.fragmento_id,
    obra_id: f.obra_id,
    autor: f.autor,
    titulo: f.titulo,
    url_origen: f.url_origen,
    contenido: f.contenido,
    regla: f.regla === "de_pago" ? "de_pago" : "libre",
    precio_por_consulta: f.regla === "de_pago" ? redondear4(Number(f.precio_por_consulta)) : 0,
    similitud: f.similitud === null ? null : redondear4(f.similitud),
    atribucion: `Con aporte de ${f.autor}`,
  };
}

/**
 * Quita lo que no tiene que ver con la pregunta.
 * La búsqueda por significado siempre devuelve "lo más parecido", aunque no se parezca:
 * sin este filtro, una pregunta cualquiera podría terminar cobrando contenido irrelevante.
 *
 * Con gte-small las similitudes salen muy juntas (en las pruebas del 6 dic, preguntas sin
 * relación daban hasta 0.83 y las relevantes 0.87–0.93), por eso se usan dos reglas:
 *   * mínimo absoluto: similitud >= minimo
 *   * margen relativo: similitud >= (la mejor similitud) - margen
 * Sin embedding de la pregunta (falló el modelo) no se filtra: solo hubo búsqueda por texto.
 * Con embedding, similitud null = solo coincidió por alguna palabra suelta: se descarta.
 */
export function filtrarRelevantes(
  fragmentos: FragmentoBuscado[],
  minimo: number,
  hayEmbedding: boolean,
  margen = Infinity,
): FragmentoBuscado[] {
  if (!hayEmbedding) return fragmentos;
  const conSimilitud = fragmentos.filter((f) => f.similitud !== null);
  if (conSimilitud.length === 0) return [];
  const mejor = Math.max(...conSimilitud.map((f) => f.similitud as number));
  const corte = Math.max(minimo, mejor - margen);
  return conSimilitud.filter((f) => (f.similitud as number) >= corte);
}

/** Agrupa por obra conservando el orden de relevancia (primer fragmento de cada obra). */
function obrasEnOrden(fragmentos: FragmentoBuscado[]): FragmentoBuscado[] {
  const vistas = new Map<string, FragmentoBuscado>();
  for (const f of fragmentos) if (!vistas.has(f.obra_id)) vistas.set(f.obra_id, f);
  return [...vistas.values()];
}

export function aplicarSemaforo(encontrados: FragmentoBuscado[], pago: OpcionesPago): Decision {
  // Defensa extra: aunque buscar_fragmentos ya las excluye, nunca se entrega algo prohibido.
  const permitidos = encontrados.filter((f) => f.regla === "libre" || f.regla === "de_pago");

  const libres = permitidos.filter((f) => f.regla === "libre");
  const obrasLibres = obrasEnOrden(libres);
  const obrasPago = obrasEnOrden(permitidos.filter((f) => f.regla === "de_pago"));

  const obras_de_pago: ObraDePago[] = obrasPago.map((f) => ({
    obra_id: f.obra_id,
    titulo: f.titulo,
    autor: f.autor,
    precio: redondear4(Number(f.precio_por_consulta)),
  }));
  const precio = redondear4(obras_de_pago.reduce((s, o) => s + o.precio, 0));

  const filasLibres: FilaConsulta[] = obrasLibres.map((f) => ({
    obra_id: f.obra_id,
    fragmento_id: f.fragmento_id,
    resultado: "respondida",
    costo: 0,
    pagada: false,
  }));

  const pagoSuficiente = pago.aceptar_pago && pago.precio_maximo !== null && pago.precio_maximo >= precio;

  if (obrasPago.length > 0 && !pagoSuficiente) {
    return {
      tipo: "pago_requerido",
      fragmentos_libres: libres.map(conAtribucion),
      precio,
      obras_de_pago,
      filas: [
        ...filasLibres,
        ...obrasPago.map((f): FilaConsulta => ({
          obra_id: f.obra_id,
          fragmento_id: f.fragmento_id,
          resultado: "pago_requerido",
          costo: redondear4(Number(f.precio_por_consulta)),
          pagada: false,
        })),
      ],
    };
  }

  const filasPago: FilaConsulta[] = obrasPago.map((f) => ({
    obra_id: f.obra_id,
    fragmento_id: f.fragmento_id,
    resultado: "respondida",
    costo: redondear4(Number(f.precio_por_consulta)),
    pagada: true,
  }));

  return {
    tipo: "respondida",
    fragmentos: permitidos.map(conAtribucion),
    costo_total: precio,
    // Sin resultados también se registra la llamada (cuenta para el límite de uso).
    filas: filasLibres.length + filasPago.length > 0
      ? [...filasLibres, ...filasPago]
      : [{ obra_id: null, fragmento_id: null, resultado: "respondida", costo: 0, pagada: false }],
  };
}
