// T2 · Prueba de humo de las funciones de ejecución (reservar, guardar, Holm, publicar).
// Las pruebas a fondo de cada fase están en T10b, T10c, T10d y T19. Requiere BD_PRUEBAS_URL.
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { holmEnMemoria, mulberry32 } from "../estadistica.ts";
import {
  borrarEscenario,
  codigoDeError,
  conectar,
  crearEscenario,
  crearResultado,
  crearSondeo,
  type Escenario,
  hexAleatorio,
  SIN_BD,
  type Sql,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

async function preregistrar(sql: Sql, corridaId: string) {
  await sql`select auditoria_preregistrar(${corridaId})`;
}

async function reservar(
  sql: Sql,
  corridaId: string,
  lote: string,
  max = 10,
  segundos = 60,
  defecto = "opt_out",
) {
  return await sql`
    select id, clave_idempotencia, estado, omitido_motivo
      from auditoria_reservar_sondeos(${corridaId}, ${lote}, ${max}, ${segundos}, ${defecto}, array['libre'])`;
}

Deno.test({
  name: "reservar respeta el presupuesto global y guardar es idempotente y exige el lote vigente",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql, { presupuesto: 0.025 });
    try {
      await crearSondeo(sql, e, { clave: "1", cota: 0.01 });
      await crearSondeo(sql, e, { clave: "2", cota: 0.01 });
      await crearSondeo(sql, e, { clave: "3", cota: 0.01 });
      await preregistrar(sql, e.corridaId);

      const lote = crypto.randomUUID();
      const primeras = await reservar(sql, e.corridaId, lote);
      assertEquals(primeras.length, 2, "0.01 + 0.01 cabe en 0.025; la tercera no");

      const datos = { estado: "ok", costo_usd: 0.004, tokens_entrada: 10, tokens_salida: 5, latencia_ms: 30 };
      const [g1] = await sql`select auditoria_guardar_sondeo(${primeras[0].id}, ${lote}, ${
        sql.json(datos)
      }) as v`;
      const [g2] = await sql`select auditoria_guardar_sondeo(${primeras[0].id}, ${lote}, ${
        sql.json(datos)
      }) as v`;
      assertEquals([g1.v, g2.v], [true, false], "repetir guardar no hace nada");
      const [otroLote] = await sql`
        select auditoria_guardar_sondeo(${primeras[1].id}, ${crypto.randomUUID()}, ${sql.json(datos)}) as v`;
      assertEquals(otroLote.v, false, "un lote distinto no escribe");

      const [c] =
        await sql`select costo_usd::float8 as costo from auditoria_corridas where id = ${e.corridaId}`;
      assertAlmostEquals(c.costo, 0.004, 1e-12);

      // comprometido = 0.004 real + 0.01 reservada = 0.014; la tercera (0.01) ya cabe
      const segundas = await reservar(sql, e.corridaId, lote);
      assertEquals(segundas.length, 1);
      assertEquals(segundas[0].clave_idempotencia, "3");
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "una reserva vencida vuelve a pendiente, su cota pasa a costo incierto y el lote viejo no escribe",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      await crearSondeo(sql, e, { cota: 0.03 });
      await preregistrar(sql, e.corridaId);
      const viejo = crypto.randomUUID();
      const r1 = await reservar(sql, e.corridaId, viejo, 10, 1);
      assertEquals(r1.length, 1);
      await new Promise((r) => setTimeout(r, 1200));

      const nuevo = crypto.randomUUID();
      const r2 = await reservar(sql, e.corridaId, nuevo, 10, 60);
      assertEquals(r2.length, 1);
      assertEquals(r2[0].id, r1[0].id);
      const [c] = await sql`
        select costo_incierto_usd::float8 as incierto from auditoria_corridas where id = ${e.corridaId}`;
      assertAlmostEquals(c.incierto, 0.03, 1e-12);

      const [g] = await sql`
        select auditoria_guardar_sondeo(${r1[0].id}, ${viejo}, ${sql.json({ estado: "ok" })}) as v`;
      assertEquals(g.v, false);
      const [s] = await sql`select intentos, lote_id from auditoria_sondeos where id = ${r1[0].id}`;
      assertEquals(s.intentos, 2);
      assertEquals(s.lote_id, nuevo);
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "reservar omite sin consentimiento y prefijo en obra de pago; no reserva si se pidio cancelar",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const libre = await crearEscenario(sql);
    const pago = await crearEscenario(sql, { regla: "de_pago" });
    try {
      // libre, sin fila de preferencias, defecto opt_in -> sin consentimiento
      const s1 = await crearSondeo(sql, libre, { tipo: "recuerdo" });
      const control = await crearSondeo(sql, libre, { tipo: "control_positivo" });
      await preregistrar(sql, libre.corridaId);
      const r = await reservar(sql, libre.corridaId, crypto.randomUUID(), 10, 60, "opt_in");
      assertEquals(r.length, 1);
      assertEquals(r[0].id, control.id, "el control no depende del consentimiento");
      const [o1] = await sql`select estado, omitido_motivo from auditoria_sondeos where id = ${s1.id}`;
      assertEquals([o1.estado, o1.omitido_motivo], ["omitido", "sin_consentimiento"]);

      // de pago con consentimiento: recuerdo se reserva, prefijo se omite (D8)
      await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${pago.creadorId}, true)`;
      const rec = await crearSondeo(sql, pago, { tipo: "recuerdo" });
      const pre = await crearSondeo(sql, pago, { tipo: "prefijo" });
      await preregistrar(sql, pago.corridaId);
      await sql`update auditoria_corridas set cancelacion_pedida = true where id = ${pago.corridaId}`;
      assertEquals((await reservar(sql, pago.corridaId, crypto.randomUUID(), 10, 60, "opt_in")).length, 0);
      await sql`update auditoria_corridas set cancelacion_pedida = false where id = ${pago.corridaId}`;
      const r2 = await reservar(sql, pago.corridaId, crypto.randomUUID(), 10, 60, "opt_in");
      assertEquals(r2.length, 1);
      assertEquals(r2[0].id, rec.id);
      const [o2] = await sql`select estado, omitido_motivo from auditoria_sondeos where id = ${pre.id}`;
      assertEquals([o2.estado, o2.omitido_motivo], ["omitido", "regla_sin_prefijo"]);
    } finally {
      await borrarEscenario(sql, libre);
      await borrarEscenario(sql, pago);
      await sql.end();
    }
  },
});

async function crearFamilia(sql: Sql, e: Escenario, tamano: number, semilla: number): Promise<number[]> {
  // una obra por prueba, para respetar el único (corrida, obra, modelo, prueba)
  const generador = mulberry32(semilla);
  const logP: number[] = [];
  for (let i = 0; i < tamano; i++) {
    const [obra] = await sql`
      insert into obras (creador_id, titulo, hash_sha256, regla, estado)
      values (${e.creadorId}, ${"holm " + i}, ${hexAleatorio()}, 'libre', 'lista') returning id`;
    // un cuarto de las pruebas con p = 1 (empates); el resto con log p entre -60 y 0
    const valor = i % 4 === 0 ? 0 : -60 * generador.siguiente();
    logP.push(valor);
    await sql`
      insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                        version_metodologia, log_p_crudo, p_crudo)
      values (${e.corridaId}, 'simulado', ${e.creadorId}, ${obra.id}, ${e.modeloId}, 'exacta', '1.0.0',
              ${valor}, ${Math.exp(valor)})`;
  }
  return logP;
}

Deno.test({
  name: "Holm en SQL por lotes coincide con holmEnMemoria, repetir un lote no cambia nada y un hueco falla",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const logP = await crearFamilia(sql, e, 30, 2026);
      await preregistrar(sql, e.corridaId);
      const [m] = await sql`select auditoria_holm_ordenar(${e.corridaId}) as v`;
      assertEquals(m.v, 30);

      assertEquals(
        await codigoDeError(() => sql`select auditoria_holm_ajustar(${e.corridaId}, 5, 10)`),
        "22023",
      );
      let pendientes = 30;
      let desde = 1;
      while (desde <= 30) {
        const hasta = desde + 6;
        const [r] = await sql`select auditoria_holm_ajustar(${e.corridaId}, ${desde}, ${hasta}) as v`;
        // repetir el mismo lote no cambia el avance
        const [repetido] = await sql`select auditoria_holm_ajustar(${e.corridaId}, ${desde}, ${hasta}) as v`;
        assertEquals(repetido.v, r.v);
        pendientes = r.v;
        desde = hasta + 1;
      }
      assertEquals(pendientes, 0);

      const filas = await sql`
        select o.titulo, r.log_p_ajustado, r.p_ajustado from auditoria_resultados r
          join obras o on o.id = r.obra_id where r.corrida_id = ${e.corridaId}`;
      const esperados = holmEnMemoria(logP);
      assertEquals(filas.length, 30);
      for (let i = 0; i < filas.length; i++) {
        const indice = Number(filas[i].titulo.replace("holm ", ""));
        assertAlmostEquals(filas[i].log_p_ajustado, esperados[indice], 1e-9);
        assertAlmostEquals(filas[i].p_ajustado, Math.exp(esperados[indice]), 1e-12);
      }
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "publicar: real escribe en auditorias y marca visible_titular; simulado no; fase incorrecta falla",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const real = await crearEscenario(sql, { modo: "real" });
    const simulado = await crearEscenario(sql, { modo: "simulado" });
    try {
      for (const e of [real, simulado]) {
        await crearResultado(sql, e);
        await preregistrar(sql, e.corridaId);
      }
      assertEquals(
        await codigoDeError(() => sql`select auditoria_publicar_corrida(${real.corridaId}, 10)`),
        "55000",
        "en_curso no se publica",
      );
      for (const e of [real, simulado]) {
        await sql`update auditoria_corridas set estado = 'completada', fase = 'publicar' where id = ${e.corridaId}`;
        const [r] = await sql`select auditoria_publicar_corrida(${e.corridaId}, 10) as v`;
        assertEquals(r.v, 0);
        const [c] = await sql`select fase, terminada_en from auditoria_corridas where id = ${e.corridaId}`;
        assertEquals(c.fase, "terminada");
        assert(c.terminada_en instanceof Date);
      }

      const aud =
        await sql`select modelo, canario_detectado, p_valor::float8, umbral::float8, prompt, respuesta
                              from auditorias where obra_id = ${real.obraId}`;
      assertEquals(aud.length, 1);
      assert(aud[0].modelo.endsWith("/modelo-prueba"));
      assertEquals([aud[0].canario_detectado, aud[0].p_valor, aud[0].umbral], [false, 1, 0.01]);
      assertEquals([aud[0].prompt, aud[0].respuesta], [null, null]);
      const [vr] = await sql`select visible_titular, auditoria_id from auditoria_resultados
                              where corrida_id = ${real.corridaId}`;
      assertEquals(vr.visible_titular, true);
      assert(vr.auditoria_id !== null);

      const audSim = await sql`select 1 from auditorias where obra_id = ${simulado.obraId}`;
      assertEquals(audSim.length, 0);
      const [vs] =
        await sql`select visible_titular from auditoria_resultados where corrida_id = ${simulado.corridaId}`;
      assertEquals(vs.visible_titular, false);

      // publicar de nuevo una corrida terminada no hace nada
      const [otra] = await sql`select auditoria_publicar_corrida(${real.corridaId}, 10) as v`;
      assertEquals(otra.v, 0);
      assertEquals((await sql`select 1 from auditorias where obra_id = ${real.obraId}`).length, 1);
    } finally {
      await borrarEscenario(sql, real);
      await borrarEscenario(sql, simulado);
      await sql.end();
    }
  },
});
