// Acceso a la base de datos para el motor de fases (design §9.2). Usa el cliente `postgres`
// (en produccion, con SUPABASE_DB_URL; en pruebas, con BD_PRUEBAS_URL). Las operaciones atomicas
// viven en funciones SQL `auditoria_*`; aqui solo hay utilidades comunes.
import type postgres from "postgres";
import { CatalogoPlantillas, type FilaPlantilla } from "./plantillas.ts";
import type { LlamarRpc } from "./sembrador.ts";

/** Cliente `postgres` o una transaccion de ese cliente (ambos se usan como etiqueta de plantilla). */
export type Ejecutor = postgres.Sql;

/** LlamarRpc sobre postgres: select * from public.<funcion>(p_x => $1, ...). */
export function rpcPostgres(ejecutor: Ejecutor): LlamarRpc {
  return async (funcion, argumentos) => {
    if (!/^auditoria_[a-z_]+$/.test(funcion)) throw new Error(`funcion no permitida: ${funcion}`);
    const nombres = Object.keys(argumentos);
    const partes: string[] = [];
    const valores: unknown[] = [];
    for (let i = 0; i < nombres.length; i++) {
      if (!/^p_[a-z_]+$/.test(nombres[i])) throw new Error(`argumento no permitido: ${nombres[i]}`);
      partes.push(`${nombres[i]} => $${i + 1}`);
      const valor = argumentos[nombres[i]];
      valores.push(valor === undefined ? null : valor);
    }
    const filas = await ejecutor.unsafe(
      `select * from public.${funcion}(${partes.join(", ")})`,
      // deno-lint-ignore no-explicit-any
      valores as any[],
    );
    const salida: Record<string, unknown>[] = [];
    for (const fila of filas) salida.push({ ...fila });
    return salida;
  };
}

/** Plantillas activas de `auditoria_plantillas` (la version mas alta de cada clave e idioma). */
export async function cargarCatalogo(ejecutor: Ejecutor): Promise<CatalogoPlantillas> {
  const filas = await ejecutor`
    select clave, idioma, version, texto from auditoria_plantillas where activa`;
  const plantillas: FilaPlantilla[] = [];
  for (const fila of filas) {
    plantillas.push({
      clave: fila.clave as string,
      idioma: fila.idioma as string,
      version: Number(fila.version),
      texto: fila.texto as string,
    });
  }
  return new CatalogoPlantillas(plantillas);
}

/**
 * Ejecuta `fn` dentro de un punto de guardado si el ejecutor es una transaccion; si no, la ejecuta
 * tal cual. Sirve para reintentar una sentencia que puede fallar sin abortar la transaccion.
 */
export function conPuntoDeGuardado<T>(ejecutor: Ejecutor, fn: (e: Ejecutor) => Promise<T>): Promise<T> {
  const candidato = ejecutor as unknown as {
    savepoint?: (fn: (e: Ejecutor) => Promise<T>) => Promise<T>;
  };
  if (typeof candidato.savepoint === "function") {
    return candidato.savepoint((e) => fn(e));
  }
  return fn(ejecutor);
}

export function codigoSql(error: unknown): string | null {
  const codigo = (error as { code?: unknown })?.code;
  return typeof codigo === "string" ? codigo : null;
}
