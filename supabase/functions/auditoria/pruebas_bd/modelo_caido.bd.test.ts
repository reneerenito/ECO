// T18 · Un modelo caido no invalida a los demas (R11.7, R12.5). Corrida simulada con dos modelos mock,
// uno que siempre falla con 5xx (agota los reintentos). Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { borrarInsertados, insertarPlan, type PlanObra } from "../herramientas/datos_sinteticos.ts";
import { correrSimulada } from "./ayudas/corridas.ts";
import { conectar, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

function obra(i: number): PlanObra {
  return {
    titulo: `Obra modelo caido ${i}`,
    regla: i % 2 === 0 ? "libre" : "de_pago",
    idioma: "es",
    parrafos: [`Primer parrafo ${i} con texto suficiente.`, `Segundo parrafo ${i}.`, `Tercer parrafo ${i}.`],
  };
}

async function mock(sql: Sql, idModelo: string): Promise<string> {
  const [m] = await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values ('eco-mock', 'mock', ${idModelo}, true, 0.1, 0.4, 1000) returning id`;
  return m.id;
}

Deno.test({
  name: "un modelo mock que siempre falla deja la corrida parcial y el otro modelo conserva niveles validos",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const activos = await sql`select id from auditoria_modelos where activo`;
    await sql`update auditoria_modelos set activo = false where activo`;
    const sano = await mock(sql, `sano-${crypto.randomUUID().slice(0, 8)}`);
    const caido = await mock(sql, `caido-${crypto.randomUUID().slice(0, 8)}`);
    const datos = await insertarPlan(sql, [{
      nombre: "Titular modelo caido",
      obras: [obra(1), obra(2), obra(3)],
    }]);
    const corridas: string[] = [];
    const esperas: number[] = [];
    try {
      const c = await correrSimulada(
        sql,
        {
          probabilidad: 1,
          ajustarMock: (cfg, modeloId) => (modeloId === caido ? { ...cfg, falla: "http_5xx" } : cfg),
        },
        {},
        { reintentos: { dormir: (ms) => (esperas.push(ms), Promise.resolve()), baseMs: 1 } },
      );
      corridas.push(c.id);

      const [corrida] = await sql`select estado, fase from auditoria_corridas where id = ${c.id}`;
      assertEquals([corrida.estado, corrida.fase], ["parcial", "terminada"]);
      const [alerta] = await sql`
        select count(*)::int as n from auditoria_alertas where corrida_id = ${c.id} and tipo = 'corrida_parcial'`;
      assertEquals(alerta.n, 1);

      // todos los sondeos del modelo caido terminan en error tras agotar los reintentos (3)
      const sondeos = await sql`
        select modelo_id, estado, tipo_error, reintentos, costo_usd from auditoria_sondeos where corrida_id = ${c.id}`;
      let delSano = 0;
      for (const s of sondeos) {
        if (s.modelo_id === caido) {
          assertEquals([s.estado, s.tipo_error, s.reintentos], ["error", "http_5xx", 3]);
          assertEquals(Number(s.costo_usd ?? 0), 0);
        } else {
          assertEquals(s.estado, "ok");
          delSano++;
        }
      }
      assert(delSano > 0);
      assert(esperas.length > 0, "debia haber esperas entre reintentos");

      // niveles: el modelo sano tiene evidencia en sus 3 obras; el caido queda invalido (su control positivo fallo)
      const niveles = await sql`
        select modelo_id, nivel, n_sondeos from auditoria_resultados where corrida_id = ${c.id}`;
      assertEquals(niveles.length, 6);
      for (const n of niveles) {
        if (n.modelo_id === sano) {
          assertEquals(n.nivel, "evidencia");
          assert(n.n_sondeos > 0);
        } else assertEquals(n.nivel, "invalido");
      }
      const alertasPositivo = await sql`
        select clave from auditoria_alertas where corrida_id = ${c.id} and tipo = 'control_positivo'`;
      assertEquals(alertasPositivo.map((a) => a.clave), [caido]);
    } finally {
      await sql`delete from auditoria_corridas where id = any(${corridas}::uuid[])`;
      await borrarInsertados(sql, datos);
      await sql`delete from auditoria_modelos where id in (${sano}, ${caido})`;
      if (activos.length > 0) {
        await sql`update auditoria_modelos set activo = true where id = any(${
          activos.map((a) => a.id)
        }::uuid[])`;
      }
      await sql.end();
    }
  },
});
