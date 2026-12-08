// Reintentos con espera exponencial (design §8.4). Reloj, azar y espera se inyectan.
// Esta funcion no esta conectada a `ejecutar`: eso corresponde a T10b.

import { ErrorModelo, type TipoErrorModelo } from "./clientes/tipos.ts";

export const TIPOS_REINTENTABLES: TipoErrorModelo[] = ["red", "timeout", "http_408", "http_429", "http_5xx"];

export interface OpcionesReintentos {
  /** Reintentos adicionales al primer intento (AUDITORIA_REINTENTOS_MAX). */
  maximo: number;
  baseMs?: number;
  topeMs?: number;
  /** Numero en [0, 1). Por defecto Math.random. */
  aleatorio?: () => number;
  dormir?: (ms: number) => Promise<void>;
}

/**
 * El proveedor pidio esperar mas que el tope: el sondeo debe volver a `pendiente` con `no_antes_de`
 * en lugar de bloquear el lote.
 */
export class ReintentoDiferido extends Error {
  esperaMs: number;
  causa: ErrorModelo;

  constructor(esperaMs: number, causa: ErrorModelo) {
    super(`reintentar despues de ${esperaMs} ms`);
    this.name = "ReintentoDiferido";
    this.esperaMs = esperaMs;
    this.causa = causa;
  }
}

export interface ResultadoReintentos<T> {
  valor: T;
  /** Reintentos realmente hechos (0 si el primer intento funciono). */
  reintentos: number;
}

function dormirReal(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

export function esReintentable(error: unknown): error is ErrorModelo {
  return error instanceof ErrorModelo && TIPOS_REINTENTABLES.indexOf(error.tipo) >= 0;
}

/** Espera de respaldo exponencial: min(tope, base * 2^intento) * (0.5 + aleatorio()). */
export function esperaExponencial(
  intento: number,
  baseMs: number,
  topeMs: number,
  aleatorio: number,
): number {
  return Math.min(topeMs, baseMs * Math.pow(2, intento)) * (0.5 + aleatorio);
}

/**
 * Ejecuta `fn` y la repite si falla con red, timeout, 408, 429 o 5xx, hasta `maximo` reintentos.
 * - Con `Retry-After` menor o igual al tope, espera exactamente eso.
 * - Con `Retry-After` mayor que el tope, lanza `ReintentoDiferido`.
 * - Los errores no reintentables (http_4xx, formato u otros) se lanzan de inmediato.
 * - Al agotar los reintentos, lanza el ultimo ErrorModelo.
 */
export async function conReintentos<T>(
  fn: (intento: number) => Promise<T>,
  opciones: OpcionesReintentos,
): Promise<ResultadoReintentos<T>> {
  const baseMs = opciones.baseMs ?? 500;
  const topeMs = opciones.topeMs ?? 20_000;
  const aleatorio = opciones.aleatorio ?? Math.random;
  const dormir = opciones.dormir ?? dormirReal;
  if (!Number.isInteger(opciones.maximo) || opciones.maximo < 0) {
    throw new RangeError("maximo debe ser un entero >= 0");
  }

  for (let intento = 0;; intento++) {
    try {
      const valor = await fn(intento);
      return { valor, reintentos: intento };
    } catch (error) {
      if (!esReintentable(error) || intento >= opciones.maximo) {
        throw error;
      }
      let espera: number;
      if (error.reintentarEnMs !== undefined) {
        if (error.reintentarEnMs > topeMs) {
          throw new ReintentoDiferido(error.reintentarEnMs, error);
        }
        espera = error.reintentarEnMs;
      } else {
        espera = esperaExponencial(intento, baseMs, topeMs, aleatorio());
      }
      await dormir(espera);
    }
  }
}
