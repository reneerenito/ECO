// Ayudas para las pruebas de fases (T10a en adelante). Requieren BD_PRUEBAS_URL.
import { type ConfigAuditoria, validarConfig } from "../../config.ts";
import { crearMotor, type Motor } from "../../fases/motor.ts";
import type { DepsMotor } from "../../fases/tipos.ts";
import { SembradorFragmentos, SembradorSimulado } from "../../sembrador.ts";
import {
  borrarEscenario,
  crearEscenario,
  crearObraConFragmentos,
  embeddingDePrueba,
  type Escenario,
  rpcPostgres,
  type Sql,
} from "./bd.ts";

export function configDePrueba(cambios: Record<string, string> = {}): ConfigAuditoria {
  const env: Record<string, string> = {
    ECO_ENTORNO: "pruebas",
    INGESTA_SECRET: "secreto-falso-largo",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "llave-falsa",
    SUPABASE_DB_URL: "postgresql://postgres:falsa@localhost:54322/postgres",
    AUDITORIA_ALFA: "0.01",
    AUDITORIA_PRESUPUESTO_MAX_USD: "2.00",
    AUDITORIA_CONSENTIMIENTO_POR_DEFECTO: "opt_in",
    ECO_IDIOMA_POR_DEFECTO: "es",
    AUDITORIA_SECRETO_BAJA: "otro-secreto-falso",
    ECO_URL_PANEL: "http://localhost:3000",
  };
  const nombres = Object.keys(cambios);
  for (let i = 0; i < nombres.length; i++) env[nombres[i]] = cambios[nombres[i]];
  const r = validarConfig(env);
  if (r.config === null) throw new Error(`configuracion de prueba invalida: ${r.faltantes} ${r.invalidas}`);
  return r.config;
}

export function depsDePrueba(sql: Sql, modeloId: string, config = configDePrueba()): DepsMotor {
  return {
    sql,
    config,
    modelosIds: [modeloId],
    salidaRegistro: () => {},
    fabricaSembrador: (rpc, modo) =>
      modo === "real" ? new SembradorFragmentos(rpc, embeddingDePrueba) : new SembradorSimulado(rpc),
  };
}

export function motorDePrueba(sql: Sql, modeloId: string, config = configDePrueba()): Motor {
  return crearMotor(depsDePrueba(sql, modeloId, config));
}

export interface EscenarioFases extends Escenario {
  obraLibre: string;
  obraPago: string;
  obraProhibida: string;
  /** Titular sin preferencia: no tiene consentimiento con `opt_in`. */
  creadorSinConsentimiento: string;
  obraSinConsentimiento: string;
}

/** Titular con consentimiento y tres obras (libre, de pago, prohibida) con fragmentos; otro titular sin consentimiento. */
export async function crearEscenarioFases(
  sql: Sql,
  modo: "simulado" | "real" = "simulado",
): Promise<EscenarioFases> {
  const e = await crearEscenario(sql, { modo });
  await sql`delete from obras where id = ${e.obraId}`;
  await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${e.creadorId}, true)`;
  const libre = await crearObraConFragmentos(sql, e.creadorId, 3, { regla: "libre" });
  const pago = await crearObraConFragmentos(sql, e.creadorId, 2, { regla: "de_pago" });
  const prohibida = await crearObraConFragmentos(sql, e.creadorId, 2, { regla: "prohibido" });
  const [otro] =
    await sql`insert into creadores (nombre) values (${"titular sin consentimiento"}) returning id`;
  const sin = await crearObraConFragmentos(sql, otro.id, 2, { regla: "libre" });
  return {
    ...e,
    obraLibre: libre.obraId,
    obraPago: pago.obraId,
    obraProhibida: prohibida.obraId,
    creadorSinConsentimiento: otro.id,
    obraSinConsentimiento: sin.obraId,
  };
}

export async function borrarEscenarioFases(
  sql: Sql,
  e: EscenarioFases,
  corridasExtra: string[] = [],
): Promise<void> {
  await borrarEscenario(sql, e, corridasExtra);
  await sql`delete from creadores where id = ${e.creadorSinConsentimiento}`;
}

/** Llama a `avanzar` hasta que la corrida llegue a `fase` (maximo 50 lotes). */
export async function avanzarHasta(motor: Motor, corridaId: string, sql: Sql, fase: string): Promise<number> {
  for (let lotes = 1; lotes <= 50; lotes++) {
    const [c] = await sql`select fase from auditoria_corridas where id = ${corridaId}`;
    if (c.fase === fase) return lotes - 1;
    await motor.avanzar(corridaId);
  }
  throw new Error(`la corrida no llego a la fase ${fase}`);
}

export { rpcPostgres };
