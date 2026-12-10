// Reglas de negocio de las obras que el panel puede cambiar. Funciones puras (con pruebas).
//
// Fuente de verdad: la base de P1. Aquí solo se repiten sus reglas para dar mensajes claros
// ANTES de llamar a Supabase; la base vuelve a validarlo todo:
//  * check obra_de_pago_con_precio: regla <> 'de_pago' or precio_por_consulta > 0
//  * precio numeric(10,4): hasta 4 decimales y menos de 1 000 000
//  * grant update (titulo, regla, precio_por_consulta, tema, idioma, estado) para authenticated
//  * trigger obras_transiciones_estado (migración 20261211000100): solo lista <-> retirada

export const REGLAS = ["libre", "de_pago", "prohibido"] as const;
export type Regla = (typeof REGLAS)[number];

export const ESTADOS = ["procesando", "lista", "error", "retirada"] as const;
export type EstadoObra = (typeof ESTADOS)[number];

export const ETIQUETA_REGLA: Record<Regla, string> = {
  libre: "Libre",
  de_pago: "De pago",
  prohibido: "Prohibida",
};

export const DESCRIPCION_REGLA: Record<Regla, string> = {
  libre: "Cualquier IA puede consultarla gratis, con atribución.",
  de_pago: "La IA debe pagar el precio por consulta para recibirla.",
  prohibido: "Nunca se entrega a ninguna IA.",
};

export const ETIQUETA_ESTADO: Record<EstadoObra, string> = {
  procesando: "Procesando",
  lista: "Publicada",
  error: "Con error",
  retirada: "Retirada",
};

export const PRECIO_MAXIMO = 999_999.9999;
const LONGITUD_MAXIMA_TITULO = 300;
const LONGITUD_MAXIMA_TEMA = 100;
const IDIOMA = /^[a-z]{2}(-[A-Z]{2})?$/;

export function esRegla(valor: unknown): valor is Regla {
  return typeof valor === "string" && (REGLAS as readonly string[]).includes(valor);
}

export function esEstado(valor: unknown): valor is EstadoObra {
  return typeof valor === "string" && (ESTADOS as readonly string[]).includes(valor);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function esUuid(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

/**
 * Convierte el texto del formulario en precio (USD). Acepta "0.02", "0,02" y " 1 ".
 * Devuelve null si no es un número válido con hasta 4 decimales dentro del rango de la columna.
 */
export function leerPrecio(texto: string): number | null {
  const limpio = texto.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,4})?$/.test(limpio)) return null;
  const precio = Number(limpio);
  if (!Number.isFinite(precio) || precio < 0 || precio > PRECIO_MAXIMO) return null;
  return precio;
}

export interface EntradaCambiosObra {
  titulo: string;
  regla: string;
  precio: string;
  tema: string;
  idioma: string;
}

export interface CambiosObra {
  titulo: string;
  regla: Regla;
  precio_por_consulta: number;
  tema: string | null;
  idioma: string;
}

export type ResultadoValidacion<T, K extends string> =
  | { ok: true; valor: T }
  | { ok: false; errores: Partial<Record<K, string>> };

/** Precio con la misma regla que /obras (P1): solo las obras de pago guardan precio. */
export function precioSegunRegla(
  regla: Regla,
  textoPrecio: string,
): { ok: true; precio: number } | { ok: false; error: string } {
  if (regla !== "de_pago") return { ok: true, precio: 0 };
  const precio = leerPrecio(textoPrecio);
  if (precio === null) return { ok: false, error: "Escribe un precio en USD con hasta 4 decimales (por ejemplo 0.02)." };
  if (precio <= 0) return { ok: false, error: "Una obra de pago necesita un precio mayor que 0." };
  return { ok: true, precio };
}

export function validarCambiosObra(
  e: EntradaCambiosObra,
): ResultadoValidacion<CambiosObra, keyof EntradaCambiosObra> {
  const errores: Partial<Record<keyof EntradaCambiosObra, string>> = {};

  const titulo = e.titulo.trim();
  if (!titulo) errores.titulo = "El título no puede quedar vacío.";
  else if (titulo.length > LONGITUD_MAXIMA_TITULO) errores.titulo = `Máximo ${LONGITUD_MAXIMA_TITULO} caracteres.`;

  let precio = 0;
  if (!esRegla(e.regla)) {
    errores.regla = "Elige libre, de pago o prohibida.";
  } else {
    const r = precioSegunRegla(e.regla, e.precio);
    if (r.ok) precio = r.precio;
    else errores.precio = r.error;
  }

  const tema = e.tema.trim();
  if (tema.length > LONGITUD_MAXIMA_TEMA) errores.tema = `Máximo ${LONGITUD_MAXIMA_TEMA} caracteres.`;

  const idioma = e.idioma.trim() || "es";
  if (!IDIOMA.test(idioma)) errores.idioma = "Usa un código de idioma como es, en o pt-BR.";

  if (Object.keys(errores).length > 0) return { ok: false, errores };
  return {
    ok: true,
    valor: { titulo, regla: e.regla as Regla, precio_por_consulta: precio, tema: tema || null, idioma },
  };
}

/** Cambios de estado que el creador puede hacer desde el panel (igual que el trigger de P1). */
export function transicionPermitida(actual: string, nueva: string): boolean {
  return (actual === "lista" && nueva === "retirada") || (actual === "retirada" && nueva === "lista");
}

/** Botón que corresponde a una obra según su estado, o null si no se puede cambiar. */
export function accionDeEstado(actual: string): { nueva: EstadoObra; etiqueta: string } | null {
  if (actual === "lista") return { nueva: "retirada", etiqueta: "Retirar obra" };
  if (actual === "retirada") return { nueva: "lista", etiqueta: "Volver a publicar" };
  return null;
}

/** Fila de `obras` tal como la lee el panel (COLUMNAS_OBRAS en lib/columnas.ts). */
export interface Obra {
  id: string;
  titulo: string;
  tipo: string;
  origen: string;
  url_origen: string | null;
  regla: string;
  precio_por_consulta: number | string;
  idioma: string;
  tema: string | null;
  estado: string;
  /** Motivo del estado "error", escrito por /obras (P1). */
  error: string | null;
  num_fragmentos: number;
  hash_sha256: string;
  sellado_en: string;
  publicado_en: string | null;
  creado_en: string;
}

/** Solo las obras lista o retirada se pueden editar (la RLS de P1 lo exige en el with check). */
export function obraEditable(estado: string): boolean {
  return estado === "lista" || estado === "retirada";
}

/** Minutos tras los cuales una obra en "procesando" se considera atascada. */
/** Igual que MINUTOS_ATASCADA de supabase/functions/obras/index.ts (P1): a partir de ahí /obras la reemplaza. */
export const MINUTOS_ATASCADA = 10;

/**
 * Una obra que sigue en "procesando" varios minutos después de registrarse no va a terminar:
 * /obras la fragmenta dentro de la misma petición, y si esa petición se corta nadie la retoma.
 * (Los embeddings ya no cuentan: se calculan en segundo plano después de marcarla «lista».)
 */
export function obraAtascada(estado: string, creadoEn: string, ahora: Date = new Date()): boolean {
  if (estado !== "procesando") return false;
  const inicio = new Date(creadoEn).getTime();
  if (!Number.isFinite(inicio)) return false;
  return ahora.getTime() - inicio > MINUTOS_ATASCADA * 60_000;
}
