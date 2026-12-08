// T19 · Presupuesto por titular, concurrencia y tasa (design §8.5, §9.2; R10.3, R10.8, R12.3–12.4).
// Requiere BD_PRUEBAS_URL; sin ella se salta. En todas las pruebas se comprueba que el gasto real queda dentro del
// presupuesto de la corrida y que ningun titular pasa su tope.
import { assert, assertEquals } from "@std/assert";
import { crearMotor } from "../fases/motor.ts";
import { faseEjecutar } from "../fases/ejecutar.ts";
import { cargarCatalogo } from "../bd.ts";
import { filaACorrida } from "../fases/motor.ts";
import type { DepsMotor } from "../fases/tipos.ts";
import {
  depsConCliente,
  ejecutarTodo,
  prepararEjecucion,
  Registrador,
  respuestaOk,
} from "./ayudas/clientes.ts";
import { borrarEscenarioFases, crearEscenarioFases } from "./ayudas/fases.ts";
import { conectar, crearObraConFragmentos, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

/** Gasto real y comprometido de la corrida, y gasto por titular; falla si alguno pasa su tope. */
async function verificarTopes(
  sql: Sql,
  corridaId: string,
): Promise<{ gasto: number; porTitular: Map<string, number> }> {
  const [c] = await sql`
    select costo_usd, costo_incierto_usd, presupuesto_max_usd, pct_max_por_titular from auditoria_corridas
     where id = ${corridaId}`;
  const gasto = Number(c.costo_usd) + Number(c.costo_incierto_usd);
  assert(
    gasto <= Number(c.presupuesto_max_usd) + 1e-12,
    `gasto ${gasto} > presupuesto ${c.presupuesto_max_usd}`,
  );
  const tope = Number(c.pct_max_por_titular) / 100 * Number(c.presupuesto_max_usd);
  const filas = await sql`
    select creador_id, coalesce(sum(costo_usd), 0) as gasto from auditoria_sondeos
     where corrida_id = ${corridaId} and creador_id is not null group by creador_id`;
  const porTitular = new Map<string, number>();
  for (const f of filas) {
    porTitular.set(f.creador_id, Number(f.gasto));
    assert(Number(f.gasto) <= tope + 1e-12, `el titular ${f.creador_id} gasto ${f.gasto} > tope ${tope}`);
  }
  // la suma de los costos de los sondeos coincide con el costo de la corrida
  const [s] =
    await sql`select coalesce(sum(costo_usd), 0) as n from auditoria_sondeos where corrida_id = ${corridaId}`;
  assertEquals(Math.round(Number(s.n) * 1e6), Math.round(Number(c.costo_usd) * 1e6));
  return { gasto, porTitular };
}

async function segundoTitular(sql: Sql): Promise<string> {
  const [c] = await sql`insert into creadores (nombre) values ('segundo titular presupuesto') returning id`;
  await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${c.id}, true)`;
  await crearObraConFragmentos(sql, c.id, 3, { regla: "libre" });
  await crearObraConFragmentos(sql, c.id, 2, { regla: "de_pago" });
  return c.id;
}

Deno.test({
  name: "tope por titular: ningun titular pasa su porcentaje y la corrida cierra abortada_presupuesto",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    const otro = await segundoTitular(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      // 0,05 % de 2 USD = 0,001 USD por titular; la cota de un sondeo ronda 0,0007 y su costo real 0,0002
      await sql`update auditoria_corridas set pct_max_por_titular = 0.05 where id = ${e.corridaId}`;
      await ejecutarTodo(deps, e.corridaId);
      const { porTitular } = await verificarTopes(sql, e.corridaId);
      assertEquals(porTitular.size, 2);
      for (const g of porTitular.values()) assert(g > 0, "cada titular debia ejecutar algo");

      const [n] = await sql`
        select count(*) filter (where estado = 'pendiente' and creador_id is not null)::int as obra_pendientes,
               count(*) filter (where creador_id is null and estado = 'ok')::int as controles_ok,
               count(*) filter (where creador_id is null)::int as controles
          from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      assert(n.obra_pendientes > 0, "debian quedar sondeos de obra sin ejecutar por el tope");
      assertEquals(n.controles_ok, n.controles, "los controles no cuentan para el tope por titular");

      // el resto de las fases cierra la corrida como abortada_presupuesto, con su alerta
      const motor = crearMotor(deps);
      for (let i = 0; i < 20; i++) {
        const [c] = await sql`select fase from auditoria_corridas where id = ${e.corridaId}`;
        if (c.fase === "terminada") break;
        await motor.avanzar(e.corridaId);
      }
      const [c] = await sql`select estado, fase from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c.estado, c.fase], ["abortada_presupuesto", "terminada"]);
      const [a] = await sql`
        select count(*)::int as n from auditoria_alertas where corrida_id = ${e.corridaId} and tipo = 'presupuesto_agotado'`;
      assertEquals(a.n, 1);
      await verificarTopes(sql, e.corridaId);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql`delete from creadores where id = ${otro}`;
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "presupuesto global bajo: cierre abortada_presupuesto sin pasar el presupuesto, tambien con costo incierto",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const deps = depsConCliente(sql, e, new Registrador(() => respuestaOk({ tokensSalida: null })));
      await prepararEjecucion(sql, deps, e);
      // con tokens null se cobra la cota completa: es el peor caso para el presupuesto
      await sql`update auditoria_corridas set presupuesto_max_usd = 0.003 where id = ${e.corridaId}`;
      // una reserva vencida suma su cota a costo_incierto
      const [r] = await sql`
        select * from auditoria_reservar_sondeos(${e.corridaId}::uuid, gen_random_uuid(), 1, 120, 'opt_in', array['libre'])`;
      await sql`update auditoria_sondeos set reservado_hasta = now() - interval '1 second' where id = ${r.id}`;
      const motor = crearMotor(deps);
      for (let i = 0; i < 40; i++) {
        const [c] = await sql`select fase from auditoria_corridas where id = ${e.corridaId}`;
        if (c.fase === "terminada") break;
        await motor.avanzar(e.corridaId);
      }
      const [c] = await sql`
        select estado, fase, costo_incierto_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c.estado, c.fase], ["abortada_presupuesto", "terminada"]);
      assert(Number(c.costo_incierto_usd) > 0);
      const { gasto } = await verificarTopes(sql, e.corridaId);
      assert(gasto > 0.0015, `gasto ${gasto}: debia acercarse al presupuesto`);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "limite_por_minuto: un lote no reserva mas de lo que el modelo admite por minuto",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await sql`update auditoria_modelos set limite_por_minuto = 3 where id = ${e.modeloId}`;
      const motor = crearMotor(deps);
      const r1 = await motor.avanzar(e.corridaId);
      assertEquals([r1.conteo.reservados, r1.conteo.ok, r1.faseTerminada], [3, 3, false]);
      // dentro del mismo minuto no se reserva nada mas
      const r2 = await motor.avanzar(e.corridaId);
      assertEquals([r2.conteo.reservados, r2.faseTerminada], [0, false]);
      assertEquals(cliente.peticiones.length, 3);
      // pasado el minuto (se corre la hora de inicio hacia atras), el siguiente lote toma 3 mas
      await sql`update auditoria_sondeos set iniciado_en = iniciado_en - interval '2 minutes'
                 where modelo_id = ${e.modeloId}`;
      const r3 = await motor.avanzar(e.corridaId);
      assertEquals(r3.conteo.reservados, 3);
      assertEquals(cliente.peticiones.length, 6);
      await verificarTopes(sql, e.corridaId);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "concurrencia por modelo: nunca mas de concurrencia_maxima llamadas a la vez",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      let enVuelo = 0;
      let maximo = 0;
      const cliente = new Registrador(async () => {
        enVuelo++;
        maximo = Math.max(maximo, enVuelo);
        await new Promise((r) => setTimeout(r, 20));
        enVuelo--;
        return respuestaOk();
      });
      const deps: DepsMotor = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      for (const limite of [2, 1, 4]) {
        await sql`update auditoria_modelos set concurrencia_maxima = ${limite} where id = ${e.modeloId}`;
        await sql`update auditoria_sondeos set estado = 'pendiente', lote_id = null, terminado_en = null
                   where corrida_id = ${e.corridaId} and estado = 'ok'`;
        maximo = 0;
        const [fila] = await sql`select * from auditoria_corridas where id = ${e.corridaId}`;
        const r = await faseEjecutar.lote({
          sql,
          deps,
          config: deps.config,
          corrida: filaACorrida(fila),
          loteId: crypto.randomUUID(),
          catalogo: await cargarCatalogo(sql),
        });
        assert((r.conteo?.reservados ?? 0) > limite, "el lote debia tener mas sondeos que la concurrencia");
        assertEquals(maximo, limite, `concurrencia ${limite}`);
      }
      await verificarTopes(sql, e.corridaId);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});
