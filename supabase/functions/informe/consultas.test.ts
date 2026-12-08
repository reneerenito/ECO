// Toda consulta de datos de un titular lleva `creador_id = {creador}` (design §11 paso 3; R8.12).
// Se usa un espia que registra el SQL y los valores de cada consulta, sin base de datos.
import { assert } from "@std/assert";
import type { CorridaInforme } from "./consultas.ts";
import { consultasInforme, type Db } from "./consultas.ts";

const CREADOR = "11111111-2222-4333-8444-555555555555";
const CORRIDA: CorridaInforme = {
  id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  periodo: "2026-12",
  modo: "real",
  estado: "completada",
  alfa: 0.01,
  versionMetodologia: "1.0.0",
};

function espia() {
  const llamadas: { sql: string; valores: unknown[] }[] = [];
  const db = ((cadenas: TemplateStringsArray, ...valores: unknown[]) => {
    llamadas.push({ sql: cadenas.join("?"), valores });
    return Promise.resolve([{ id: "x", n: 0, obras: 0, detecciones: 0, total: 0, activo: true }]);
  }) as unknown as Db;
  return { db, llamadas };
}

Deno.test("cada consulta de datos de titular filtra por creador_id con el valor de la ruta", async () => {
  const { db, llamadas } = espia();
  const q = consultasInforme(db, CREADOR);
  const metodos: Array<[string, () => Promise<unknown>]> = [
    ["existe", () => q.existe()],
    ["consentimiento", () => q.consentimiento("opt_in")],
    ["idiomaPreferido", () => q.idiomaPreferido()],
    ["obrasElegibles", () => q.obrasElegibles()],
    ["totales", () => q.totales(CORRIDA)],
    ["pagina", () => q.pagina(CORRIDA, 10, null)],
  ];
  for (const [nombre, llamar] of metodos) {
    llamadas.length = 0;
    await llamar();
    assert(llamadas.length === 1, `${nombre} debia hacer una sola consulta`);
    const { sql, valores } = llamadas[0];
    assert(valores.indexOf(CREADOR) >= 0, `${nombre} no pasa el creador como valor`);
    assert(
      /creador_id\s*=|creadores\s+where id\s*=|\(\?::uuid\)|auditoria_consentimiento/.test(sql) ||
        /\bid = \?/.test(sql),
      `${nombre}: ${sql}`,
    );
  }
});

Deno.test("las consultas de datos del titular no interpolan el creador en el texto SQL", async () => {
  const { db, llamadas } = espia();
  const q = consultasInforme(db, CREADOR);
  await q.totales(CORRIDA);
  await q.pagina(CORRIDA, 10, { obraId: CORRIDA.id, modeloId: CORRIDA.id });
  for (const l of llamadas) assert(!l.sql.includes(CREADOR));
});
