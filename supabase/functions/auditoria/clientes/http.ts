// Ayudas compartidas por los adaptadores reales (design §8.2). Sin estado global.
// `fetch`, el reloj y la lectura de variables se inyectan para probar sin red.

import { ErrorConfiguracion, ErrorModelo, type PeticionModelo } from "./tipos.ts";

/** Columnas de `auditoria_modelos` que usan los adaptadores. */
export interface FilaModeloReal {
  id_modelo: string;
  url_base?: string | null;
  variable_llave?: string | null;
}

export interface DepsCliente {
  fetch?: typeof fetch;
  /** Reloj en milisegundos. */
  ahora?: () => number;
  timeoutMs?: number;
  leerVariable?: (nombre: string) => string | undefined;
}

export interface DepsResueltas {
  fetch: typeof fetch;
  ahora: () => number;
  timeoutMs: number;
  leerVariable: (nombre: string) => string | undefined;
}

export const TIMEOUT_POR_DEFECTO_MS = 30_000;

export function resolverDeps(deps: DepsCliente = {}): DepsResueltas {
  return {
    fetch: deps.fetch ?? ((entrada, init) => fetch(entrada, init)),
    ahora: deps.ahora ?? (() => Date.now()),
    timeoutMs: deps.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS,
    leerVariable: deps.leerVariable ?? ((nombre) => Deno.env.get(nombre)),
  };
}

/** Lee la llave desde la variable de entorno indicada por la fila. Nunca incluye su valor en errores. */
export function leerLlave(fila: FilaModeloReal, deps: DepsResueltas): string {
  const nombre = fila.variable_llave;
  if (!nombre || !/^AUDITORIA_LLAVE_[A-Z0-9_]+$/.test(nombre)) {
    throw new ErrorConfiguracion("variable_llave_invalida");
  }
  const valor = deps.leerVariable(nombre);
  if (valor === undefined || valor.trim() === "") {
    throw new ErrorConfiguracion("llave_faltante", `falta la variable ${nombre}`);
  }
  return valor.trim();
}

/** URL base sin barra final. Con `defecto` null, la fila debe traerla. */
export function resolverUrlBase(fila: FilaModeloReal, defecto: string | null): string {
  const cruda = fila.url_base && fila.url_base.trim() !== "" ? fila.url_base.trim() : defecto;
  if (cruda === null) {
    throw new ErrorConfiguracion("url_base_faltante");
  }
  if (!/^https?:\/\/[^\s]+$/.test(cruda)) {
    throw new ErrorConfiguracion("url_base_invalida");
  }
  return cruda.replace(/\/+$/, "");
}

/** Interpreta Retry-After (segundos enteros o fecha HTTP) y devuelve milisegundos, o undefined. */
export function leerRetryAfter(valor: string | null, ahoraMs: number): number | undefined {
  if (valor === null) {
    return undefined;
  }
  const texto = valor.trim();
  if (/^[0-9]+$/.test(texto)) {
    return Number(texto) * 1000;
  }
  const fecha = Date.parse(texto);
  if (Number.isNaN(fecha)) {
    return undefined;
  }
  return Math.max(0, fecha - ahoraMs);
}

export interface RespuestaJson {
  json: unknown;
  latenciaMs: number;
}

function esAborto(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * POST con cuerpo JSON. Aplica el timeout y la senal del llamador, y traduce todo fallo a ErrorModelo.
 * Los mensajes de error contienen solo el estado HTTP: nunca el cuerpo, la URL con llave ni cabeceras.
 */
export async function publicarJson(
  url: string,
  cabeceras: Record<string, string>,
  cuerpo: unknown,
  peticion: PeticionModelo,
  deps: DepsResueltas,
): Promise<RespuestaJson> {
  const control = new AbortController();
  const alAbortar = () => control.abort();
  if (peticion.senal.aborted) {
    throw new ErrorModelo("timeout", "senal abortada");
  }
  peticion.senal.addEventListener("abort", alAbortar, { once: true });
  const temporizador = setTimeout(alAbortar, deps.timeoutMs);
  const inicio = deps.ahora();
  try {
    let respuesta: Response;
    try {
      respuesta = await deps.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...cabeceras },
        body: JSON.stringify(cuerpo),
        signal: control.signal,
      });
    } catch (error) {
      if (esAborto(error) || control.signal.aborted) {
        throw new ErrorModelo("timeout", "tiempo agotado");
      }
      throw new ErrorModelo("red", "fallo de red");
    }

    const estado = respuesta.status;
    if (estado < 200 || estado >= 300) {
      const reintentarEnMs = leerRetryAfter(respuesta.headers.get("retry-after"), deps.ahora());
      try {
        await respuesta.body?.cancel();
      } catch {
        // El cuerpo no interesa.
      }
      if (estado === 408) {
        throw new ErrorModelo("http_408", "HTTP 408", reintentarEnMs);
      }
      if (estado === 429) {
        throw new ErrorModelo("http_429", "HTTP 429", reintentarEnMs);
      }
      if (estado >= 500) {
        throw new ErrorModelo("http_5xx", `HTTP ${estado}`, reintentarEnMs);
      }
      if (estado >= 400) {
        throw new ErrorModelo("http_4xx", `HTTP ${estado}`);
      }
      throw new ErrorModelo("formato", `HTTP ${estado} inesperado`);
    }

    let json: unknown;
    try {
      json = await respuesta.json();
    } catch (error) {
      if (esAborto(error) || control.signal.aborted) {
        throw new ErrorModelo("timeout", "tiempo agotado");
      }
      throw new ErrorModelo("formato", "cuerpo no es JSON");
    }
    return { json, latenciaMs: Math.max(0, deps.ahora() - inicio) };
  } finally {
    clearTimeout(temporizador);
    peticion.senal.removeEventListener("abort", alAbortar);
  }
}

export function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

/** Entero no negativo o null. */
export function enteroONulo(valor: unknown): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

export function textoONulo(valor: unknown): string | null {
  return typeof valor === "string" && valor !== "" ? valor : null;
}
