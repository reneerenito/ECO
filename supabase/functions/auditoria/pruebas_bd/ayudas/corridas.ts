// Corridas simuladas por la API (manejador de `auditoria`), para pruebas de punta a punta.
import { assertEquals } from "@std/assert";
import type { ConfigMock } from "../../clientes/mock.ts";
import { configMockDeCorrida } from "../../corridas.ts";
import { crearManejador } from "../../manejador.ts";
import { periodoDePrueba, type Sql } from "./bd.ts";
import { configDePrueba, depsDePrueba } from "./fases.ts";

export const LLAVE = "secreto-falso-largo";

export async function llamar(
  h: (r: Request) => Promise<Response>,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
): Promise<{ status: number; cuerpo: Record<string, unknown> }> {
  const r = await h(
    new Request(`http://localhost/functions/v1${ruta}`, {
      method: metodo,
      headers: { "x-eco-ingesta-key": LLAVE, "content-type": "application/json" },
      body: metodo === "GET" || cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    }),
  );
  return { status: r.status, cuerpo: await r.json() };
}

export interface CorridaSimulada {
  id: string;
  periodo: string;
}

/**
 * Crea la corrida simulada por la API y la lleva a `terminada` solo con `avanzar`. `ajustarMock` recibe la
 * configuracion del mock armada con los canarios de la corrida (probabilidad dada) y puede cambiarla.
 */
export async function correrSimulada(
  sql: Sql,
  mock: {
    probabilidad: number;
    contaminar?: boolean;
    ajustarMock?: (c: ConfigMock, modeloId: string) => ConfigMock;
  },
  cambiosConfig: Record<string, string> = {},
  extra: {
    reintentos?: { dormir?: (ms: number) => Promise<void>; baseMs?: number };
    /** Destino de los logs del motor; por defecto se descartan. */
    salidaRegistro?: (linea: string) => void;
  } = {},
  maxLotes = 100,
): Promise<CorridaSimulada> {
  const config = configDePrueba({
    AUDITORIA_OBRAS_POR_TITULAR: "12",
    AUDITORIA_MAX_SONDEOS_CORRIDA: "5000",
    ...cambiosConfig,
  });
  const base = depsDePrueba(sql, "sin-modelo", config);
  const h = crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: {
      fabricaSembrador: base.fabricaSembrador,
      salidaRegistro: extra.salidaRegistro ?? (() => {}),
      reintentos: extra.reintentos,
      configMockDe: async (corridaId, modeloId) => {
        let c = await configMockDeCorrida(sql, corridaId, mock.probabilidad, 9);
        if (mock.contaminar) {
          const [n] = await sql`
            select secreto from auditoria_canarios
             where corrida_id = ${corridaId} and tipo = 'control_negativo' order by id limit 1`;
          c.contaminar = n.secreto;
        }
        if (mock.ajustarMock) c = mock.ajustarMock(c, modeloId);
        return c;
      },
    },
  });
  const periodo = periodoDePrueba();
  const creada = await llamar(h, "POST", "/auditoria/corridas", { periodo, modo: "simulado", semilla: 4 });
  assertEquals(creada.status, 201, JSON.stringify(creada.cuerpo));
  const id = (creada.cuerpo.corrida as { id: string }).id;
  for (let lotes = 0; lotes < maxLotes; lotes++) {
    const r = await llamar(h, "POST", `/auditoria/corridas/${id}/avanzar`);
    assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
    if (r.cuerpo.terminada === true) return { id, periodo };
  }
  throw new Error("la corrida no termino");
}
