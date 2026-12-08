// T29 · Prueba de carga en modo simulado (R21.9): 200 titulares con 1 a 10 obras, corrida simulada completa por la
// API. Comprueba tiempo bajo PRUEBA_CARGA_MAX_SEGUNDOS (por defecto 300), costo dentro del presupuesto y aislamiento
// del informe en 20 titulares elegidos al azar (con semilla).
// Requiere BD_PRUEBAS_URL; sin ella se salta. Con PRUEBA_CARGA_TITULARES se puede cambiar el numero de titulares.
import { assert, assertEquals } from "@std/assert";
import { crearManejadorInforme } from "../../informe/manejador.ts";
import { mulberry32 } from "../estadistica.ts";
import {
  borrarInsertados,
  generarPlan,
  type InsertadoTitular,
  insertarPlan,
  type PlanTitular,
} from "../herramientas/datos_sinteticos.ts";
import { configDePrueba } from "./ayudas/fases.ts";
import { correrSimulada, LLAVE } from "./ayudas/corridas.ts";
import { conectar, SIN_BD } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const TITULARES = Number(Deno.env.get("PRUEBA_CARGA_TITULARES") ?? "200");
const MAX_SEGUNDOS = Number(Deno.env.get("PRUEBA_CARGA_MAX_SEGUNDOS") ?? "300");
const SEMILLA = 2029;

Deno.test({
  name: `carga: ${TITULARES} titulares x 1-10 obras en modo simulado, tiempo, presupuesto y aislamiento`,
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock'`).length > 0;
    await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                     limite_por_minuto)
      values ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 100000)
      on conflict (proveedor, id_modelo) do update set activo = true, limite_por_minuto = 100000`;
    // 1 a 10 obras por titular, deterministas por semilla
    const g = mulberry32(SEMILLA);
    const plan: PlanTitular[] = [];
    for (let t = 0; t < TITULARES; t++) {
      const n = 1 + Math.floor(g.siguiente() * 10);
      const uno = generarPlan(1, n, SEMILLA + t)[0];
      plan.push({ nombre: `Titular de carga ${t + 1}`, obras: uno.obras });
    }
    let datos: InsertadoTitular[] = [];
    let corridaId = "";
    try {
      const t0 = Date.now();
      datos = await insertarPlan(sql, plan);
      const tInsercion = (Date.now() - t0) / 1000;
      const t1 = Date.now();
      const c = await correrSimulada(
        sql,
        { probabilidad: 0.5 },
        {
          AUDITORIA_LOTE_MAX_SONDEOS: "200",
          AUDITORIA_OBRAS_POR_TITULAR: "3",
          AUDITORIA_MAX_SONDEOS_CORRIDA: "20000",
          AUDITORIA_PRESUPUESTO_MAX_USD: "2.00",
        },
        {},
        1000,
      );
      corridaId = c.id;
      const tCorrida = (Date.now() - t1) / 1000;

      const [k] = await sql`
        select estado, fase, costo_usd::float as costo, costo_incierto_usd::float as incierto,
               presupuesto_max_usd::float as presupuesto, sondeos_planeados, pruebas_planeadas
          from auditoria_corridas where id = ${corridaId}`;
      const [s] = await sql`
        select count(*)::int as total, count(*) filter (where estado = 'ok')::int as ok
          from auditoria_sondeos where corrida_id = ${corridaId}`;
      const [r] = await sql`
        select count(distinct creador_id)::int as titulares, count(*)::int as pruebas
          from auditoria_resultados where corrida_id = ${corridaId}`;
      let obras = 0;
      for (let i = 0; i < plan.length; i++) obras += plan[i].obras.length;
      console.log(JSON.stringify({
        evento: "resultado_carga",
        titulares: TITULARES,
        obras,
        titulares_auditados: r.titulares,
        pruebas: r.pruebas,
        sondeos: s.total,
        sondeos_ok: s.ok,
        segundos_insercion: Math.round(tInsercion * 10) / 10,
        segundos_corrida: Math.round(tCorrida * 10) / 10,
        costo_usd: k.costo,
        presupuesto_usd: k.presupuesto,
        estado: k.estado,
      }));

      assertEquals([k.fase, k.estado], ["terminada", "completada"]);
      assert(tCorrida < MAX_SEGUNDOS, `la corrida tardo ${tCorrida} s (maximo ${MAX_SEGUNDOS})`);
      assert(k.costo + k.incierto <= k.presupuesto, `costo ${k.costo} + ${k.incierto} > ${k.presupuesto}`);
      assertEquals(s.ok, s.total);
      assertEquals(s.total, Number(k.sondeos_planeados));
      assert(r.titulares > TITULARES * 0.8, `solo ${r.titulares} titulares con pruebas`);

      // aislamiento: 20 titulares al azar; cada informe trae solo sus obras y sus totales
      const informe = crearManejadorInforme({
        resultadoConfig: { config: configDePrueba(), faltantes: [], invalidas: [] },
        sql,
        verificarJwt: () => Promise.resolve(null),
      });
      const elegidos = new Set<number>();
      const ga = mulberry32(SEMILLA + 1);
      while (elegidos.size < Math.min(20, datos.length)) {
        elegidos.add(Math.floor(ga.siguiente() * datos.length));
      }
      for (const i of elegidos) {
        const d = datos[i];
        const propias = new Set<string>();
        for (const o of d.obras) propias.add(o.id);
        const resp = await informe(
          new Request(
            `http://localhost/functions/v1/informe/v1/${d.creadorId}?modo=simulado&mes=${c.periodo}&limite=200`,
            { headers: { "x-eco-ingesta-key": LLAVE } },
          ),
        );
        assertEquals(resp.status, 200);
        const cuerpo = await resp.json();
        const [esperado] = await sql`
          select count(*)::int as n, count(distinct obra_id)::int as obras from auditoria_resultados
           where corrida_id = ${corridaId} and creador_id = ${d.creadorId}`;
        assertEquals(cuerpo.resultados.length, esperado.n);
        assertEquals(cuerpo.obras_auditadas, esperado.obras);
        for (const f of cuerpo.resultados) {
          assert(propias.has(f.obra_id), "el informe trae una obra de otro titular");
        }
      }
    } finally {
      if (corridaId !== "") await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});
