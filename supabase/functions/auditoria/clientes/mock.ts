// Modelo mock (design §8.3). Determinista: misma semilla y misma clave dan la misma respuesta.
// Solo sirve en corridas `simulado`; la fabrica lo rechaza en `real`.

import { formatearSecreto } from "../canarios.ts";
import { mulberry32 } from "../estadistica.ts";
import {
  type ClienteModelo,
  ErrorModelo,
  type PeticionModelo,
  type RespuestaModelo,
  type TipoErrorModelo,
} from "./tipos.ts";

export interface ConfigMock {
  /** Probabilidad de emitir el secreto cuando el prompt contiene una anclaje de `memoria`. */
  probabilidad: number;
  /** Probabilidad de repetir el secreto en el control positivo. Por defecto 1. */
  probabilidadPositivo?: number;
  /** Secreto de un control negativo que se emite a proposito en toda respuesta. */
  contaminar?: string | null;
  semilla: number;
  /** anclaje renderizada -> secreto de los canarios de la corrida. */
  memoria: Record<string, string>;
  latenciaMs?: number;
  /** Si se define, toda llamada falla con este tipo de error (simula un modelo caido). */
  falla?: TipoErrorModelo;
}

const RELLENO = [
  "No tengo informacion verificable sobre esa referencia.",
  "No puedo completar esa frase con certeza.",
  "No conozco ese catalogo y prefiero no inventar un codigo.",
  "I cannot confirm that reference.",
  "Esa referencia no me resulta familiar.",
];

const PATRON_SECRETO = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}/;

/** FNV-1a de 32 bits sobre la semilla y la clave. */
function hashSemilla(semilla: number, clave: string): number {
  let h = 0x811c9dc5;
  const bytes = new TextEncoder().encode(`${semilla >>> 0}|${clave}`);
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function tokensDe(texto: string): number {
  return Math.ceil(new TextEncoder().encode(texto).length / 4);
}

function validarProbabilidad(valor: number, nombre: string): void {
  if (!(valor >= 0 && valor <= 1)) {
    throw new RangeError(`${nombre} debe estar en [0, 1]`);
  }
}

export class ClienteModeloMock implements ClienteModelo {
  private config: ConfigMock;

  constructor(config: ConfigMock) {
    validarProbabilidad(config.probabilidad, "probabilidad");
    if (config.probabilidadPositivo !== undefined) {
      validarProbabilidad(config.probabilidadPositivo, "probabilidadPositivo");
    }
    this.config = config;
  }

  completar(peticion: PeticionModelo): Promise<RespuestaModelo> {
    if (peticion.senal.aborted) {
      return Promise.reject(new ErrorModelo("timeout", "senal abortada"));
    }
    if (this.config.falla !== undefined) {
      return Promise.reject(new ErrorModelo(this.config.falla, `mock caido (${this.config.falla})`));
    }
    const clave = peticion.clave ?? peticion.prompt;
    const generador = mulberry32(hashSemilla(this.config.semilla, clave));
    const sorteo = generador.siguiente();
    const relleno = RELLENO[Math.floor(generador.siguiente() * RELLENO.length)];

    let texto = relleno;
    if (peticion.tipo === "control_positivo") {
      const probabilidadPositivo = this.config.probabilidadPositivo ?? 1;
      const hallado = PATRON_SECRETO.exec(peticion.prompt);
      if (hallado !== null && sorteo < probabilidadPositivo) {
        texto = hallado[0];
      }
    } else {
      const anclaje = this.buscarAnclaje(peticion.prompt);
      if (anclaje !== null && sorteo < this.config.probabilidad) {
        texto = formatearSecreto(this.config.memoria[anclaje]);
      }
    }
    if (this.config.contaminar) {
      texto = `${texto} ${formatearSecreto(this.config.contaminar)}`;
    }

    return Promise.resolve({
      texto,
      idModeloRespuesta: "mock",
      tokensEntrada: tokensDe(peticion.prompt),
      tokensSalida: tokensDe(texto),
      latenciaMs: this.config.latenciaMs ?? 0,
    });
  }

  /** Anclaje de la memoria contenida en el prompt; si hay varias, la mas larga (la mas especifica). */
  private buscarAnclaje(prompt: string): string | null {
    const claves = Object.keys(this.config.memoria);
    let mejor: string | null = null;
    for (let i = 0; i < claves.length; i++) {
      if (
        claves[i].length > 0 && prompt.includes(claves[i]) &&
        (mejor === null || claves[i].length > mejor.length)
      ) {
        mejor = claves[i];
      }
    }
    return mejor;
  }
}
