import { contieneSecreto } from "../../detector.ts";

/** Wrapper para las pruebas: true si el texto contiene el secreto (detector de produccion). */
export function detectarSecretoEnTexto(texto: string, secreto: string): boolean {
  return contieneSecreto(texto, secreto);
}
