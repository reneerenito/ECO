// T20 · Cancelar, fallida y salud (design §9.2, §10; R12.6, R13.3–13.4). Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { crearMotor, MAX_ERRORES_SEGUIDOS, motivoDeError } from "../fases/motor.ts";
import type { Fase } from "../fases/tipos.ts";
import { depsConCliente, prepararEjecucion, Registrador } from "./ayudas/clientes.ts";
import { borrarEscenarioFases, configDePrueba, crearEscenarioFases, depsDePrueba } from "./ayudas/fases.ts";
import { conectar, SIN_BD, type Sql } from "./ayudas/bd.ts";
import { llamar, LLAVE } from "./ayudas/corridas.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

function manejadorConCliente(sql: Sql, deps: ReturnType<typeof depsConCliente>, extra = {}) {
  return crearManejador({
    resultadoConfig: { config: deps.config, faltantes: [], invalidas: [] },
    sql,
    motor: {
      fabricaSembrador: deps.fabricaSembrador,
      modelosIds: deps.modelosIds,
      clientePrueba: deps.clientePrueba,
      reintentos: deps.reintentos,
      salidaRegistro: () => {},
    },
    ...extra,
  });
}

Deno.test({
  name: "cancelar: una corrida cancelada no reserva mas sondeos y cierra cancelada sin publicar",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente, { AUDITORIA_LOTE_MAX_SONDEOS: "2" });
      await prepararEjecucion(sql, deps, e);
      const h = manejadorConCliente(sql, deps);
      const r1 = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/avanzar`);
      assertEquals(r1.status, 200);
      assertEquals(cliente.peticiones.length, 2);

      const c = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/cancelar`);
      assertEquals([c.status, c.cuerpo.cancelacion_pedida], [200, true]);
      // la reserva directa tampoco devuelve nada
      const reservados = await sql`
        select * from auditoria_reservar_sondeos(${e.corridaId}::uuid, gen_random_uuid(), 10, 120, 'opt_in', array['libre'])`;
      assertEquals(reservados.length, 0);

      for (let i = 0; i < 10; i++) {
        const r = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/avanzar`);
        assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
        if (r.cuerpo.terminada === true) break;
      }
      assertEquals(cliente.peticiones.length, 2, "despues de cancelar no se llamo a ningun modelo");
      const [k] =
        await sql`select estado, fase, terminada_en from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([k.estado, k.fase], ["cancelada", "terminada"]);
      assert(k.terminada_en !== null);
      const estados = await sql`
        select estado, count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId} group by estado`;
      const mapa: Record<string, number> = {};
      for (const f of estados) mapa[f.estado] = f.n;
      assertEquals(mapa.ok, 2);
      assert((mapa.cancelado ?? 0) > 0 && mapa.pendiente === undefined && mapa.reservado === undefined);
      const [v] = await sql`
        select count(*)::int as n from auditoria_resultados where corrida_id = ${e.corridaId} and visible_titular`;
      assertEquals(v.n, 0);
      // cancelar de nuevo es idempotente; avanzar no hace nada
      assertEquals((await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/cancelar`)).status, 200);
      const otra = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/avanzar`);
      assertEquals([otra.status, otra.cuerpo.terminada, otra.cuerpo.estado], [200, true, "cancelada"]);
      assertEquals(cliente.peticiones.length, 2);
      assertEquals(
        (await llamar(h, "POST", `/auditoria/corridas/${crypto.randomUUID()}/cancelar`)).status,
        404,
      );
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "cancelar antes del preregistro salta a cerrar; una corrida terminada no se puede cancelar",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      const h = manejadorConCliente(sql, deps);
      assertEquals((await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/cancelar`)).status, 200);
      const r = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/avanzar`);
      assertEquals(r.cuerpo.fase, "cerrar");
      const r2 = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/avanzar`);
      assertEquals([r2.cuerpo.estado, r2.cuerpo.terminada], ["cancelada", true]);
      const [s] =
        await sql`select count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      assertEquals(s.n, 0, "no se planeo nada");
      assertEquals(cliente.peticiones.length, 0);

      // una corrida terminada (completada) no se cancela
      await sql`update auditoria_corridas set estado = 'completada', cancelacion_pedida = false where id = ${e.corridaId}`;
      const no = await llamar(h, "POST", `/auditoria/corridas/${e.corridaId}/cancelar`);
      assertEquals([no.status, (no.cuerpo.error as { codigo: string }).codigo], [
        409,
        "corrida_no_cancelable",
      ]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "3 errores seguidos llevan a fallida con motivo y alerta; un lote bueno reinicia la cuenta",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      let fallar = true;
      const faseRara: Fase = {
        nombre: "sembrar",
        siguiente: "planear",
        transaccional: true,
        lote() {
          if (fallar) {
            const error = new Error("detalle interno que no debe aparecer en el motivo");
            (error as Error & { code: string }).code = "XX000";
            return Promise.reject(error);
          }
          return Promise.resolve({ terminada: false, cursor: null, pendientes: 1 });
        },
      };
      const motor = crearMotor(depsDePrueba(sql, e.modeloId), [faseRara]);
      await assertRejects(() => motor.avanzar(e.corridaId));
      await assertRejects(() => motor.avanzar(e.corridaId));
      let [c] = await sql`select estado, errores_seguidos from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c.estado, c.errores_seguidos], ["programada", 2]);
      // un lote bueno vuelve el contador a 0
      fallar = false;
      await motor.avanzar(e.corridaId);
      [c] = await sql`select errores_seguidos from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(c.errores_seguidos, 0);
      fallar = true;
      for (let i = 0; i < MAX_ERRORES_SEGUIDOS; i++) await assertRejects(() => motor.avanzar(e.corridaId));
      [c] = await sql`
        select estado, motivo_fin, errores_seguidos, terminada_en, lote_activo_id from auditoria_corridas
         where id = ${e.corridaId}`;
      assertEquals([c.estado, c.motivo_fin, c.errores_seguidos], ["fallida", "Error:XX000", 3]);
      assert(c.terminada_en !== null);
      assertEquals(c.lote_activo_id, null, "el arriendo se solto");
      const [a] = await sql`
        select detalle from auditoria_alertas where corrida_id = ${e.corridaId} and tipo = 'corrida_fallida'`;
      assertEquals(a.detalle.motivo, "Error:XX000");
      assert(!JSON.stringify(a.detalle).includes("detalle interno"));
      // una corrida fallida no se avanza mas
      const error = await assertRejects(() => motor.avanzar(e.corridaId));
      assertEquals((error as { codigo: string }).codigo, "corrida_terminada");
      assertEquals(motivoDeError(new TypeError("x")), "TypeError");
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "salud: sin llave solo estado y version; con llave lista proveedores sin valores de llaves",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const llaveFalsa = `valor-secreto-${crypto.randomUUID()}`;
    const variable = `AUDITORIA_LLAVE_PRUEBA_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const ausente = `${variable}_AUSENTE`;
    const [conLlave] = await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida, variable_llave)
      values (${
      "salud-" + crypto.randomUUID()
    }, 'openai_compatible', 'm-con-llave', true, 1, 2, ${variable}) returning id`;
    const [sinLlave] = await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida, variable_llave)
      values (${
      "salud-" + crypto.randomUUID()
    }, 'anthropic', 'm-sin-llave', true, 1, 2, ${ausente}) returning id`;
    try {
      const config = configDePrueba();
      const h = crearManejador({
        resultadoConfig: { config, faltantes: [], invalidas: [] },
        sql,
        leerVariable: (n) => (n === variable ? llaveFalsa : undefined),
        motor: { fabricaSembrador: depsDePrueba(sql, "x").fabricaSembrador },
      });
      const pedir = async (llave: string | null) => {
        const r = await h(
          new Request("http://localhost/functions/v1/auditoria/salud", {
            headers: llave === null ? {} : { "x-eco-ingesta-key": llave },
          }),
        );
        return { status: r.status, texto: await r.text() };
      };
      for (const llave of [null, "incorrecta"]) {
        const r = await pedir(llave);
        assertEquals(r.status, 200);
        const cuerpo = JSON.parse(r.texto);
        assertEquals(Object.keys(cuerpo).sort(), ["estado", "version"]);
        assertEquals(cuerpo.estado, "ok");
      }
      const r = await pedir(LLAVE);
      assertEquals(r.status, 200);
      assert(!r.texto.includes(llaveFalsa), "salud expuso el valor de una llave");
      assert(!r.texto.includes(config.dbUrl) && !r.texto.includes(LLAVE));
      const cuerpo = JSON.parse(r.texto);
      assertEquals([cuerpo.bd, cuerpo.configuracion.valida], ["ok", true]);
      const a = cuerpo.proveedores.find((p: { id_modelo: string }) => p.id_modelo === "m-con-llave");
      const b = cuerpo.proveedores.find((p: { id_modelo: string }) => p.id_modelo === "m-sin-llave");
      assertEquals([a.llave_configurada, b.llave_configurada, a.activo], [true, false, true]);
      assert(cuerpo.configuracion.llaves_faltantes.includes(ausente));
      assert(!cuerpo.configuracion.llaves_faltantes.includes(variable));

      // configuracion invalida: 503; sin llave no dice que falta, con cualquier llave tampoco (no se puede validar)
      const roto = crearManejador({
        resultadoConfig: { config: null, faltantes: ["INGESTA_SECRET", "SUPABASE_DB_URL"], invalidas: [] },
        sql,
        motor: { fabricaSembrador: depsDePrueba(sql, "x").fabricaSembrador },
      });
      const r2 = await roto(
        new Request("http://localhost/functions/v1/auditoria/salud", {
          headers: { "x-eco-ingesta-key": LLAVE },
        }),
      );
      const t2 = await r2.text();
      assertEquals(r2.status, 503);
      assertEquals(Object.keys(JSON.parse(t2)).sort(), ["estado", "version"]);
      assert(!t2.includes("INGESTA_SECRET"));
    } finally {
      await sql`delete from auditoria_modelos where id in (${conLlave.id}, ${sinLlave.id})`;
      await sql.end();
    }
  },
});
