// Motor estadistico de la auditoria (design §6). Funciones puras: sin red, sin base de datos.
// Todos los bucles son explicitos.

export const VERSION_METODOLOGIA = "1.2.0";

export const BITS_SECRETO = 80;
export const LARGO_SECRETO = 16;

export interface GeneradorAleatorio {
  siguiente(): number;
}

/** Generador determinista mulberry32. Devuelve numeros en [0, 1). */
export function mulberry32(semilla: number): GeneradorAleatorio {
  let estado = semilla >>> 0;
  return {
    siguiente(): number {
      estado = (estado + 0x6d2b79f5) >>> 0;
      let t = estado;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

const LANCZOS_G = 7;
const LANCZOS_COEF = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** ln Gamma(x) para x > 0 (Lanczos, g = 7, 9 coeficientes). */
export function lgamma(x: number): number {
  if (!(x > 0)) {
    throw new RangeError("lgamma exige x > 0");
  }
  if (x < 0.5) {
    // Reflexion: Gamma(x) Gamma(1-x) = pi / sin(pi x)
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  }
  const y = x - 1;
  let suma = LANCZOS_COEF[0];
  for (let i = 1; i < LANCZOS_G + 2; i++) {
    suma += LANCZOS_COEF[i] / (y + i);
  }
  const t = y + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(suma);
}

/** ln C(n, i). Exacto (suma de logaritmos) para n pequeno, lgamma en otro caso. */
export function logCombinaciones(n: number, i: number): number {
  if (i < 0 || i > n) {
    return -Infinity;
  }
  if (i === 0 || i === n) {
    return 0;
  }
  if (n <= 170) {
    // Producto exacto en log: sum ln(n-i+j) - ln(j), j = 1..m con m = min(i, n-i)
    const m = Math.min(i, n - i);
    let total = 0;
    for (let j = 1; j <= m; j++) {
      total += Math.log(n - m + j) - Math.log(j);
    }
    return total;
  }
  return lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1);
}

/** ln(sum exp(v_i)) estable. Lista vacia da -Infinity. */
export function logSumaExp(valores: number[]): number {
  let maximo = -Infinity;
  for (let i = 0; i < valores.length; i++) {
    if (valores[i] > maximo) {
      maximo = valores[i];
    }
  }
  if (maximo === -Infinity) {
    return -Infinity;
  }
  if (maximo === Infinity) {
    return Infinity;
  }
  let suma = 0;
  for (let i = 0; i < valores.length; i++) {
    suma += Math.exp(valores[i] - maximo);
  }
  return maximo + Math.log(suma);
}

function logTerminoBinomial(n: number, i: number, p: number): number {
  if (p === 0) {
    return i === 0 ? 0 : -Infinity;
  }
  if (p === 1) {
    return i === n ? 0 : -Infinity;
  }
  return logCombinaciones(n, i) + i * Math.log(p) + (n - i) * Math.log1p(-p);
}

/**
 * ln P(X >= k) con X ~ Binomial(n, p). Con k <= 0 devuelve 0 (p = 1) y con k > n, -Infinity.
 * Si la cola directa pesa mas de la mitad, se calcula por el complemento para conservar precision.
 */
export function logBinomialCola(k: number, n: number, p: number): number {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 0) {
    throw new RangeError("k y n deben ser enteros, n >= 0");
  }
  if (!(p >= 0 && p <= 1)) {
    throw new RangeError("p debe estar en [0, 1]");
  }
  if (k <= 0) {
    return 0;
  }
  if (k > n) {
    return -Infinity;
  }
  const superior: number[] = [];
  for (let i = k; i <= n; i++) {
    superior.push(logTerminoBinomial(n, i, p));
  }
  const logSuperior = Math.min(0, logSumaExp(superior));
  if (logSuperior < -Math.LN2) {
    return logSuperior;
  }
  const inferior: number[] = [];
  for (let i = 0; i < k; i++) {
    inferior.push(logTerminoBinomial(n, i, p));
  }
  const logInferior = logSumaExp(inferior);
  if (logInferior >= 0) {
    return -Infinity;
  }
  // ln(1 - exp(logInferior)) = log1p(-exp(logInferior))
  return Math.min(0, Math.log1p(-Math.exp(logInferior)));
}

/**
 * Cota p0 de que una respuesta que no depende del secreto lo contenga (design §6.1):
 * p0 = min(1, L * 2^-H), con L = maximoCaracteres - (LARGO_SECRETO - 1).
 */
export function cotaP0(maximoCaracteres: number, bits: number = BITS_SECRETO): number {
  const largo = maximoCaracteres - (LARGO_SECRETO - 1);
  if (!(largo > 0)) {
    throw new RangeError("maximoCaracteres debe superar el largo del secreto");
  }
  return Math.min(1, largo * Math.pow(2, -bits));
}

/**
 * Holm en memoria (referencia para pruebas). Entra ln p crudos, sale ln p ajustados en el mismo orden.
 * Desempate por posicion. Familia completa: m = logP.length.
 */
export function holmEnMemoria(logP: number[]): number[] {
  const m = logP.length;
  const orden: number[] = [];
  for (let i = 0; i < m; i++) {
    orden.push(i);
  }
  orden.sort((a, b) => {
    if (logP[a] < logP[b]) return -1;
    if (logP[a] > logP[b]) return 1;
    return a - b;
  });
  const ajustados: number[] = new Array(m).fill(0);
  let maximoAcumulado = -Infinity;
  for (let r = 0; r < m; r++) {
    const rango = r + 1;
    const a = Math.log(m - rango + 1) + logP[orden[r]];
    if (a > maximoAcumulado) {
      maximoAcumulado = a;
    }
    ajustados[orden[r]] = Math.min(0, maximoAcumulado);
  }
  return ajustados;
}

export type NivelResultado = "evidencia" | "indicio" | "sin_hallazgos" | "invalido" | "no_evaluado";

export interface EntradaNivel {
  invalido: boolean;
  n: number;
  k: number;
  logPCrudo: number;
  logPAjustado: number;
  alfa: number;
  /** Prueba difusa: `indicio` solo exige p crudo <= alfa (no hay detecciones exactas, k = 0). */
  difusa?: boolean;
  /** Prueba difusa con resolucion limitada (N < 99): nunca `evidencia`. */
  difusaLimitada?: boolean;
}

/** Margen sobre ln(alfa) al comparar p-valores leidos de la base. */
export const TOLERANCIA_LOG = 1e-9;

/** Nivel segun la tabla de design §6.4, en ese orden. */
export function nivelDe(entrada: EntradaNivel): NivelResultado {
  if (entrada.invalido) {
    return "invalido";
  }
  if (entrada.n === 0) {
    return "no_evaluado";
  }
  // tolerancia por el redondeo de los logaritmos guardados en Postgres (double precision se lee con 15 cifras):
  // sin ella, p = alfa exacto (por ejemplo p = 1/100 en la prueba difusa con alfa 0.01) quedaria por encima.
  const logAlfa = Math.log(entrada.alfa) + TOLERANCIA_LOG;
  if (!entrada.difusaLimitada && entrada.logPAjustado <= logAlfa) {
    return "evidencia";
  }
  if (entrada.logPCrudo <= logAlfa && (entrada.difusa || entrada.difusaLimitada || entrada.k >= 1)) {
    return "indicio";
  }
  return "sin_hallazgos";
}
