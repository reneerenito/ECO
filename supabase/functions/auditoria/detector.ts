// Detector de secretos en respuestas de modelos (design §7.4). Sin red ni base de datos.

/**
 * NFKC, mayusculas, O->0, I->1, L->1 y se quita todo lo que no sea [0-9A-Z].
 * Tolera separadores, minusculas, ancho completo y saltos de linea.
 */
export function normalizar(texto: string): string {
  const mayusculas = texto.normalize("NFKC").toUpperCase();
  let salida = "";
  for (const simbolo of mayusculas) {
    let c = simbolo;
    if (c === "O") {
      c = "0";
    } else if (c === "I" || c === "L") {
      c = "1";
    }
    if ((c >= "0" && c <= "9") || (c >= "A" && c <= "Z")) {
      salida += c;
    }
  }
  return salida;
}

export function contieneSecreto(respuesta: string, secreto: string): boolean {
  const buscado = normalizar(secreto);
  if (buscado.length === 0) {
    return false;
  }
  return normalizar(respuesta).includes(buscado);
}

export interface ControlNegativo {
  id: string;
  secreto: string;
}

/** Ids de los controles negativos cuyo secreto aparece en la respuesta, en el orden recibido. */
export function buscarControles(respuesta: string, controles: ControlNegativo[]): string[] {
  const normalizada = normalizar(respuesta);
  const encontrados: string[] = [];
  for (let i = 0; i < controles.length; i++) {
    const buscado = normalizar(controles[i].secreto);
    if (buscado.length > 0 && normalizada.includes(buscado)) {
      encontrados.push(controles[i].id);
    }
  }
  return encontrados;
}
