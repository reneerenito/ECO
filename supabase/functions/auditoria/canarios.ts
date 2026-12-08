// Generador de canarios (design §7.1). Sin red ni base de datos.

/** Alfabeto Crockford base32: 32 simbolos, sin I, L, O, U. */
export const ALFABETO_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const LARGO_SECRETO = 16;
export const BITS_POR_SIMBOLO = 5;

/** Fuente de bytes aleatorios. La de produccion es CSPRNG; las pruebas inyectan una determinista. */
export type FuenteBytes = (cantidad: number) => Uint8Array;

export function fuenteCriptografica(cantidad: number): Uint8Array {
  const bytes = new Uint8Array(cantidad);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Secreto de 16 simbolos Crockford. Usa `byte & 31`: sin sesgo porque 256 es multiplo de 32.
 * Devuelve el secreto sin separadores (por ejemplo "7K3MQ9XD2HPAV4TN").
 */
export function generarSecreto(fuente: FuenteBytes = fuenteCriptografica): string {
  const bytes = fuente(LARGO_SECRETO);
  if (bytes.length < LARGO_SECRETO) {
    throw new RangeError("la fuente devolvio menos bytes de los pedidos");
  }
  let secreto = "";
  for (let i = 0; i < LARGO_SECRETO; i++) {
    secreto += ALFABETO_CROCKFORD[bytes[i] & 31];
  }
  return secreto;
}

/** Formato visible XXXX-XXXX-XXXX-XXXX. Acepta el secreto con o sin separadores. */
export function formatearSecreto(secreto: string): string {
  const limpio = secreto.replace(/-/g, "");
  validarSecreto(limpio);
  let formateado = "";
  for (let i = 0; i < limpio.length; i += 4) {
    if (i > 0) {
      formateado += "-";
    }
    formateado += limpio.slice(i, i + 4);
  }
  return formateado;
}

function validarSecreto(limpio: string): void {
  if (limpio.length !== LARGO_SECRETO) {
    throw new RangeError(`el secreto debe tener ${LARGO_SECRETO} simbolos`);
  }
  for (let i = 0; i < limpio.length; i++) {
    if (ALFABETO_CROCKFORD.indexOf(limpio[i]) < 0) {
      throw new RangeError("el secreto tiene simbolos fuera del alfabeto Crockford");
    }
  }
}

/** Entropia en bits de un secreto generado con `generarSecreto`: 5 bits por simbolo (80). */
export function entropiaBits(secreto: string): number {
  const limpio = secreto.replace(/-/g, "");
  validarSecreto(limpio);
  return limpio.length * BITS_POR_SIMBOLO;
}

/**
 * Texto que se anexa al fragmento: anclaje ya renderizada (plantilla `canario.anclaje` del idioma
 * de la obra, con el titulo sustituido) + " " + secreto formateado.
 */
export function textoCanario(anclaje: string, secreto: string): string {
  const anclajeLimpia = anclaje.trimEnd();
  if (anclajeLimpia.length === 0) {
    throw new RangeError("la anclaje no puede estar vacia");
  }
  return `${anclajeLimpia} ${formatearSecreto(secreto)}`;
}
