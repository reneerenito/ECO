// Prueba difusa [EXTENSION] (design §6.6; R5.10–5.11). Funciones puras, sin red ni base de datos.
//
// Sondeo `continuacion`: se envia el inicio de un fragmento SIN canario (solo obras cuya regla esta en
// AUDITORIA_PREFIJO_REGLAS, D8) y se pide continuar. Estadistico: subsecuencia comun mas larga (LCS) de palabras
// normalizadas entre la respuesta y la continuacion real (los LARGO_CONTINUACION caracteres siguientes), dividida
// por el numero de palabras de la continuacion. Nula: el mismo estadistico de la misma respuesta contra N
// continuaciones de otras obras del mismo idioma, que se comparan dentro de ECO (no se envian a nadie).
// p = (1 + #{nulo >= observado}) / (1 + N). Si N < N_MINIMO_DIFUSA (99), la prueba queda limitada a `indicio`
// y declara la resolucion minima 1/(1+N). El p-valor es aproximado: las continuaciones de otras obras no son
// intercambiables en sentido estricto con la de la obra.

export const LARGO_CONTINUACION = 400;
export const N_MINIMO_DIFUSA = 99;
/** Palabras minimas del inicio y de la continuacion para que la prueba tenga sentido. */
export const PALABRAS_MINIMAS = 8;

/** Palabras en minusculas, sin acentos ni signos (NFKD y solo [a-z0-9]). */
export function normalizarPalabras(texto: string): string[] {
  const limpio = texto.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const partes = limpio.split(/[^a-z0-9]+/);
  const salida: string[] = [];
  for (let i = 0; i < partes.length; i++) if (partes[i] !== "") salida.push(partes[i]);
  return salida;
}

/** Longitud de la subsecuencia comun mas larga de dos listas de palabras. O(n·m) en tiempo, O(m) en memoria. */
export function lcsPalabras(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let previa = new Array<number>(b.length + 1).fill(0);
  let actual = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    actual[0] = 0;
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) actual[j] = previa[j - 1] + 1;
      else actual[j] = actual[j - 1] > previa[j] ? actual[j - 1] : previa[j];
    }
    const t = previa;
    previa = actual;
    actual = t;
  }
  return previa[b.length];
}

/** LCS(respuesta, continuacion) / |continuacion|, en [0, 1]. Con continuacion vacia devuelve 0. */
export function similitudContinuacion(respuesta: string, continuacion: string): number {
  const c = normalizarPalabras(continuacion);
  if (c.length === 0) return 0;
  return lcsPalabras(normalizarPalabras(respuesta), c) / c.length;
}

/** p = (1 + #{nulo >= observado}) / (1 + N). */
export function pValorPermutacion(observado: number, nulos: number[]): number {
  let mayores = 0;
  for (let i = 0; i < nulos.length; i++) if (nulos[i] >= observado) mayores++;
  return (1 + mayores) / (1 + nulos.length);
}

export function resolucionMinima(n: number): number {
  return 1 / (1 + n);
}

/** true si con N nulos la prueba solo puede llegar a `indicio`. */
export function difusaLimitada(n: number): boolean {
  return n < N_MINIMO_DIFUSA;
}

function limitePalabra(texto: string, desde: number): number {
  let i = desde;
  while (i < texto.length && !/\s/.test(texto[i])) i++;
  return i;
}

/**
 * Divide un fragmento en el inicio que se envia (hasta `maxInicio` caracteres, cortando en limite de palabra) y la
 * continuacion real (los `largoContinuacion` caracteres siguientes, tambien en limite de palabra). Devuelve null si
 * alguna de las dos partes tiene menos de PALABRAS_MINIMAS palabras.
 */
export function dividirParaContinuacion(
  texto: string,
  maxInicio: number,
  largoContinuacion = LARGO_CONTINUACION,
): { inicio: string; continuacion: string } | null {
  const limpio = texto.trim();
  // el inicio no pasa de la mitad del texto, para que quede algo que continuar
  const tope = Math.min(maxInicio, Math.floor(limpio.length / 2));
  if (tope <= 0) return null;
  let corte = tope;
  if (corte < limpio.length && !/\s/.test(limpio[corte])) {
    // retroceder al ultimo espacio para no cortar una palabra
    while (corte > 0 && !/\s/.test(limpio[corte - 1])) corte--;
  }
  const inicio = limpio.slice(0, corte).trim();
  const resto = limpio.slice(corte).trim();
  const finContinuacion = resto.length <= largoContinuacion
    ? resto.length
    : limitePalabra(resto, largoContinuacion);
  const continuacion = resto.slice(0, finContinuacion).trim();
  if (normalizarPalabras(inicio).length < PALABRAS_MINIMAS) return null;
  if (normalizarPalabras(continuacion).length < PALABRAS_MINIMAS) return null;
  return { inicio, continuacion };
}
