// T24 · Retención (R7.8): los sondeos viejos pierden prompt y respuesta y conservan sus hashes.
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { llamar } from "./ayudas/corridas.ts";
import { borrarEscenario, conectar, crearEscenario, crearSondeo, hexAleatorio, SIN_BD } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

Deno.test({
  name:
    "auditoria_purgar_retencion: borra prompt y respuesta de lo viejo, conserva hashes y no toca lo reciente",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const viejo = await crearSondeo(sql, e);
      const reciente = await crearSondeo(sql, e);
      const sinTerminar = await crearSondeo(sql, e);
      const hashRespuestaViejo = hexAleatorio();
      await sql`
        update auditoria_sondeos
           set prompt = 'prompt viejo', respuesta = 'respuesta vieja', hash_respuesta = ${hashRespuestaViejo},
               costo_usd = 0.0012, latencia_ms = 321, tokens_entrada = 10, tokens_salida = 20,
               terminado_en = now() - interval '91 days'
         where id = ${viejo.id}`;
      await sql`
        update auditoria_sondeos
           set prompt = 'prompt reciente', respuesta = 'respuesta reciente', terminado_en = now() - interval '89 days'
         where id = ${reciente.id}`;
      await sql`update auditoria_sondeos set prompt = 'prompt sin terminar' where id = ${sinTerminar.id}`;

      const [r] = await sql`select auditoria_purgar_retencion(90) as n`;
      assertEquals(r.n, 1);

      const [v] = await sql`select * from auditoria_sondeos where id = ${viejo.id}`;
      assertEquals([v.prompt, v.respuesta], [null, null]);
      assertEquals(v.hash_prompt, viejo.hashPrompt);
      assertEquals(v.hash_respuesta, hashRespuestaViejo);
      assertEquals([Number(v.costo_usd), v.latencia_ms, v.tokens_entrada, v.tokens_salida], [
        0.0012,
        321,
        10,
        20,
      ]);
      assertEquals(v.clave_idempotencia, viejo.clave);
      const [rc] = await sql`select prompt, respuesta from auditoria_sondeos where id = ${reciente.id}`;
      assertEquals([rc.prompt, rc.respuesta], ["prompt reciente", "respuesta reciente"]);
      const [st] = await sql`select prompt from auditoria_sondeos where id = ${sinTerminar.id}`;
      assertEquals(st.prompt, "prompt sin terminar");

      // repetir no cambia nada
      const [r2] = await sql`select auditoria_purgar_retencion(90) as n`;
      assertEquals(r2.n, 0);
      // con una retencion mas corta tambien cae el reciente
      const [r3] = await sql`select auditoria_purgar_retencion(30) as n`;
      assertEquals(r3.n, 1);
      const [rc2] = await sql`select prompt, respuesta from auditoria_sondeos where id = ${reciente.id}`;
      assertEquals([rc2.prompt, rc2.respuesta], [null, null]);

      // dias invalidos
      let codigo = "";
      try {
        await sql`select auditoria_purgar_retencion(0)`;
      } catch (err) {
        codigo = (err as { code?: string }).code ?? "";
      }
      assertEquals(codigo, "22023");
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "auditoria_purgar_retencion: solo service_role la ejecuta y el cron diario queda programado",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    try {
      for (const rol of ["anon", "authenticated"]) {
        let denegado = false;
        try {
          await sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${rol}`);
            await tx`select auditoria_purgar_retencion(90)`;
          });
        } catch (err) {
          denegado = String((err as Error).message).includes("permission denied");
        }
        assert(denegado, `${rol} no debe ejecutar la purga`);
      }
      const [ext] = await sql`select count(*)::int as n from pg_extension where extname = 'pg_cron'`;
      if (ext.n === 1) {
        const trabajos = await sql`
          select schedule, command, active from cron.job where jobname = 'auditoria_purgar_retencion'`;
        assertEquals(trabajos.length, 1);
        assertEquals(trabajos[0].schedule, "17 3 * * *");
        assertEquals(trabajos[0].command, "select public.auditoria_purgar_retencion(90)");
        assertEquals(trabajos[0].active, true);
      }
    } finally {
      await sql.end();
    }
  },
});

Deno.test({
  name: "POST /auditoria/retencion/purgar usa AUDITORIA_RETENCION_DIAS y pide la llave",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const config = configDePrueba({ AUDITORIA_RETENCION_DIAS: "10" });
      const base = depsDePrueba(sql, "sin-modelo", config);
      const h = crearManejador({
        resultadoConfig: { config, faltantes: [], invalidas: [] },
        sql,
        motor: { fabricaSembrador: base.fabricaSembrador, salidaRegistro: () => {} },
      });
      const s = await crearSondeo(sql, e);
      await sql`
        update auditoria_sondeos set prompt = 'p', respuesta = 'r', terminado_en = now() - interval '11 days'
         where id = ${s.id}`;
      const sinLlave = await h(
        new Request("http://localhost/functions/v1/auditoria/retencion/purgar", { method: "POST" }),
      );
      assertEquals(sinLlave.status, 401);
      const r = await llamar(h, "POST", "/auditoria/retencion/purgar");
      assertEquals([r.status, r.cuerpo.purgados, r.cuerpo.retencion_dias], [200, 1, 10]);
      const [f] = await sql`select prompt, respuesta from auditoria_sondeos where id = ${s.id}`;
      assertEquals([f.prompt, f.respuesta], [null, null]);
      assertEquals((await llamar(h, "POST", "/auditoria/retencion/purgar")).cuerpo.purgados, 0);
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});
