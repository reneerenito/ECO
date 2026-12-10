// Historial de consultas: etiquetas, filtros y paginación. Funciones puras (con pruebas).
// El panel NUNCA lee consultas.pregunta, comprador_id ni api_key_id (decisión de P2: la pregunta
// puede contener datos personales). Ver COLUMNAS_CONSULTAS en lib/columnas.ts.
import { esIngreso } from "./ingresos";
import { esUuid } from "./obras";

export const RESULTADOS = ["respondida", "pago_requerido", "prohibida", "error"] as const;
export type Resultado = (typeof RESULTADOS)[number];

export const TAMANO_PAGINA = 25;

export interface FilaConsulta {
  id: number;
  solicitud_id: string;
  obra_id: string | null;
  resultado: string;
  costo: number | string;
  pagada: boolean;
  creado_en: string;
  obras: { titulo: string } | null;
}

/** Cómo se explica cada fila al creador. */
export function describirConsulta(f: Pick<FilaConsulta, "resultado" | "pagada" | "costo">): {
  etiqueta: string;
  detalle: string;
  cobrada: boolean;
} {
  if (esIngreso(f)) return { etiqueta: "Cobrada", detalle: "La IA pagó y recibió tu obra.", cobrada: true };
  switch (f.resultado) {
    case "respondida":
      return { etiqueta: "Libre", detalle: "Se entregó gratis (obra libre).", cobrada: false };
    case "pago_requerido":
      return { etiqueta: "Pago requerido", detalle: "La IA no aceptó pagar: no recibió la obra y no hubo cobro.", cobrada: false };
    case "prohibida":
      return { etiqueta: "Bloqueada", detalle: "La obra está prohibida: no se entregó.", cobrada: false };
    default:
      return { etiqueta: "Error", detalle: "La consulta falló.", cobrada: false };
  }
}

export interface FiltrosConsultas {
  pagina: number;
  obra: string | null;
  resultado: Resultado | "cobradas" | null;
}

type Parametros = Record<string, string | string[] | undefined>;
const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

/** Lee filtros de la URL. Cualquier valor fuera de las listas permitidas se ignora. */
export function leerFiltros(p: Parametros): FiltrosConsultas {
  const pagina = Number(texto(p.pagina) ?? "1");
  const obra = texto(p.obra);
  const resultado = texto(p.resultado);
  return {
    pagina: Number.isInteger(pagina) && pagina >= 1 && pagina <= 100_000 ? pagina : 1,
    obra: esUuid(obra) ? obra : null,
    resultado:
      resultado === "cobradas" || (RESULTADOS as readonly string[]).includes(resultado ?? "")
        ? (resultado as FiltrosConsultas["resultado"])
        : null,
  };
}

/** Rango para .range(desde, hasta) de PostgREST (ambos inclusivos). */
export function rangoPagina(pagina: number, tamano: number = TAMANO_PAGINA): [number, number] {
  const desde = (pagina - 1) * tamano;
  return [desde, desde + tamano - 1];
}

export function totalPaginas(total: number, tamano: number = TAMANO_PAGINA): number {
  return Math.max(1, Math.ceil(total / tamano));
}

/** URL de una página conservando los filtros. */
export function urlConsultas(f: FiltrosConsultas, cambios: Partial<FiltrosConsultas> = {}): string {
  const final = { ...f, ...cambios };
  const q = new URLSearchParams();
  if (final.obra) q.set("obra", final.obra);
  if (final.resultado) q.set("resultado", final.resultado);
  if (final.pagina > 1) q.set("pagina", String(final.pagina));
  const s = q.toString();
  return s ? `/panel/consultas?${s}` : "/panel/consultas";
}
