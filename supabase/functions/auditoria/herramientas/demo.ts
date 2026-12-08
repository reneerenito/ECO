// Demo de la auditoria en modo SIMULADO (T12; R4.2, R16.3). Siembra canarios simulados, crea una corrida
// `simulado` con el modelo mock y la avanza lote por lote hasta `terminada`. En produccion se niega a correr salvo
// con ECO_PERMITIR_SIMULADO=true (candado de produccion, T25).
//
//   ECO_ENTORNO=desarrollo ECO_DEMO_CREADOR_ID=<uuid del titular> SUPABASE_DB_URL=... (resto de la config) \
//     deno run --allow-env --allow-net --allow-read herramientas/demo.ts
//
// Variables opcionales: ECO_DEMO_PERIODO (AAAA-MM; por defecto el mes anterior) y ECO_DEMO_SEMILLA.
// Con AUDITORIA_MOCK_PROBABILIDAD=1 el mock reproduce los canarios y el informe muestra `evidencia`.
import postgres from "postgres";
import { type Entorno, validarConfig } from "../config.ts";
import { configMockDeCorrida, crearOExistente, ErrorCorrida } from "../corridas.ts";
import { crearMotor } from "../fases/motor.ts";
import { SembradorSimulado } from "../sembrador.ts";

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LOTES = 500;

export interface ResultadoDemo {
  codigo: number;
  corridaId: string | null;
  periodo: string | null;
}

function mesAnterior(ahora: Date): string {
  const anio = ahora.getUTCMonth() === 0 ? ahora.getUTCFullYear() - 1 : ahora.getUTCFullYear();
  const mes = ahora.getUTCMonth() === 0 ? 12 : ahora.getUTCMonth();
  return `${anio}-${String(mes).padStart(2, "0")}`;
}

const SEED = new URL("./seed_desarrollo.sql", import.meta.url);

export async function ejecutarDemo(
  env: Entorno,
  salida: (linea: string) => void = console.log,
  sqlExterno?: postgres.Sql,
): Promise<ResultadoDemo> {
  const falla = (mensaje: string): ResultadoDemo => {
    salida(`ERROR: ${mensaje}`);
    return { codigo: 1, corridaId: null, periodo: null };
  };
  const permitir = (env["ECO_PERMITIR_SIMULADO"] ?? "").trim().toLowerCase() === "true";
  if (env["ECO_ENTORNO"] === "produccion" && !permitir) {
    return falla("la demo no corre con ECO_ENTORNO=produccion sin ECO_PERMITIR_SIMULADO=true.");
  }
  const r = validarConfig(env);
  if (r.config === null) {
    return falla(
      `configuracion invalida (faltan: ${r.faltantes.join(", ")}; invalidas: ${r.invalidas.join(", ")}).`,
    );
  }
  const config = r.config;
  if (config.entorno === "produccion" && !config.permitirSimulado) {
    return falla("la demo no corre en produccion.");
  }
  const creadorId = env["ECO_DEMO_CREADOR_ID"] ?? "";
  if (!PATRON_UUID.test(creadorId)) return falla("ECO_DEMO_CREADOR_ID debe ser el UUID de un titular.");

  const sql = sqlExterno ?? postgres(config.dbUrl, { max: 2, onnotice: () => {} });
  try {
    const [titular] = await sql`select id from creadores where id = ${creadorId}::uuid`;
    if (!titular) return falla("el titular de ECO_DEMO_CREADOR_ID no existe.");
    await sql`
      insert into auditoria_preferencias (creador_id, auditoria_activa) values (${creadorId}::uuid, true)
      on conflict (creador_id) do update set auditoria_activa = true`;
    const [mock] = await sql`select 1 as n from auditoria_modelos where adaptador = 'mock' and activo`;
    if (!mock) {
      await sql.unsafe(await Deno.readTextFile(SEED));
      salida("Se activo el modelo mock de desarrollo (seed_desarrollo.sql).");
    }

    const periodo = env["ECO_DEMO_PERIODO"] ?? mesAnterior(new Date());
    const semilla = env["ECO_DEMO_SEMILLA"] === undefined ? null : Number(env["ECO_DEMO_SEMILLA"]);
    const { corrida, creada } = await crearOExistente(
      sql,
      config,
      { periodo, modo: "simulado", semilla },
      {},
    );
    salida(`Corrida simulada ${corrida.id} (${periodo}) ${creada ? "creada" : "ya existia"}.`);

    const motor = crearMotor({
      sql,
      config,
      fabricaSembrador: (rpc) => new SembradorSimulado(rpc),
      salidaRegistro: () => {},
      configMockDe: (id) => configMockDeCorrida(sql, id, config.mockProbabilidad, config.mockSemilla),
    });
    for (let lote = 1; lote <= MAX_LOTES; lote++) {
      const [c] = await sql`select fase, estado from auditoria_corridas where id = ${corrida.id}::uuid`;
      if (c.fase === "terminada") {
        salida(`Corrida terminada: estado ${c.estado}.`);
        salida(
          `Informe: GET /functions/v1/informe/v1/${creadorId}?modo=simulado&mes=${periodo} con x-eco-ingesta-key.`,
        );
        return { codigo: 0, corridaId: corrida.id, periodo };
      }
      const a = await motor.avanzar(corrida.id);
      salida(
        `lote ${lote}: fase ${a.fase}, pendientes ${a.pendientes}${
          a.faseTerminada ? " (fase terminada)" : ""
        }`,
      );
    }
    return falla(`la corrida no termino en ${MAX_LOTES} lotes.`);
  } catch (e) {
    if (e instanceof ErrorCorrida) return falla(`${e.codigo}: ${e.message}`);
    return falla(e instanceof Error ? e.name : "error desconocido");
  } finally {
    if (!sqlExterno) await sql.end();
  }
}

if (import.meta.main) {
  const env: Entorno = {};
  for (const [k, v] of Object.entries(Deno.env.toObject())) env[k] = v;
  const r = await ejecutarDemo(env);
  Deno.exit(r.codigo);
}
