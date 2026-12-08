// T28 · Reanudación y Holm por lotes a escala (design §6.3, §9.3; R5.5, R10.5–10.7, R21.8).
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { holmEnMemoria } from "../estadistica.ts";
import { crearMotor } from "../fases/motor.ts";
import { LOTE_RANGOS_HOLM } from "../fases/tipos.ts";
import { borrarEscenarioFases, crearEscenarioFases } from "./ayudas/fases.ts";
import { depsConCliente, prepararEjecucion, Registrador } from "./ayudas/clientes.ts";
import { conectar, crearCorrida, hexAleatorio, SIN_BD } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

Deno.test({
  name: "un lote que muere a la mitad: reanudar no duplica ni pierde sondeos y la corrida termina",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      // lotes de 3 sondeos: la ejecucion necesita varios lotes
      const deps = depsConCliente(sql, e, cliente, { AUDITORIA_LOTE_MAX_SONDEOS: "3" });
      const motor = crearMotor(deps);
      await prepararEjecucion(sql, deps, e);
      const [plan] =
        await sql`select sondeos_planeados, pruebas_planeadas from auditoria_corridas where id = ${e.corridaId}`;
      assert(plan.sondeos_planeados >= 9, "se necesitan mas de dos lotes");

      // dos lotes normales
      const l1 = await motor.avanzar(e.corridaId);
      const l2 = await motor.avanzar(e.corridaId);
      assertEquals([l1.conteo.ok, l2.conteo.ok], [3, 3]);
      const [hechos] = await sql`
        select count(*) filter (where estado = 'ok')::int as ok from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      assertEquals(hechos.ok, 6);

      // un tercer lote reserva 2 sondeos y muere antes de llamar a ningun modelo ni guardar nada
      const loteMuerto = crypto.randomUUID();
      const reservados = await sql`
        select id, clave_idempotencia from auditoria_reservar_sondeos(
          ${e.corridaId}::uuid, ${loteMuerto}::uuid, 2, 120, 'opt_in', ${["libre"]}::text[])`;
      assertEquals(reservados.length, 2);
      const llamadasAntes = cliente.peticiones.length;
      const claves = new Set<string>();
      for (const r of reservados) claves.add(r.clave_idempotencia as string);

      // mientras la reserva sigue viva, el proceso nuevo no la toca: solo procesa otros sondeos
      await motor.avanzar(e.corridaId);
      for (const p of cliente.peticiones.slice(llamadasAntes)) {
        assert(!claves.has(p.clave as string), "un sondeo reservado y vivo se proceso dos veces");
      }
      const [vivos] = await sql`
        select count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId} and lote_id = ${loteMuerto}`;
      assertEquals(vivos.n, 2);

      // vence la reserva del lote muerto: sus sondeos vuelven a pendiente y se ejecutan una sola vez
      await sql`update auditoria_sondeos set reservado_hasta = now() - interval '1 minute' where lote_id = ${loteMuerto}`;
      for (let lotes = 0; lotes < 100; lotes++) {
        const [c] = await sql`select fase from auditoria_corridas where id = ${e.corridaId}`;
        if (c.fase === "terminada") break;
        await motor.avanzar(e.corridaId);
      }
      const [fin] =
        await sql`select fase, estado, costo_usd, costo_incierto_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([fin.fase, fin.estado], ["terminada", "completada"]);

      // cada clave de idempotencia aparece una sola vez y todas llegaron a ok
      const filas = await sql`
        select clave_idempotencia, estado, costo_usd from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      const vistas = new Set<string>();
      let suma = 0;
      for (const f of filas) {
        assert(!vistas.has(f.clave_idempotencia as string), "clave repetida");
        vistas.add(f.clave_idempotencia as string);
        assertEquals(f.estado, "ok");
        suma += Number(f.costo_usd);
      }
      assertEquals(filas.length, Number(plan.sondeos_planeados));
      const [pend] = await sql`
        select count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId} and estado in ('pendiente', 'reservado')`;
      assertEquals(pend.n, 0);

      // ninguna clave se llamo dos veces, y el costo real es la suma de los sondeos (la reserva muerta
      // pasa su cota a costo incierto, que no se cobra dos veces)
      for (const [clave, n] of cliente.llamadasPorClave) {
        assertEquals(n, 1, `la clave ${clave} se llamo ${n} veces`);
      }
      assertEquals(cliente.peticiones.length, filas.length);
      assert(Math.abs(Number(fin.costo_usd) - suma) < 1e-9, `costo ${fin.costo_usd} distinto de ${suma}`);
      assert(Number(fin.costo_incierto_usd) > 0, "la reserva muerta debe quedar como costo incierto");

      // una prueba por (obra, modelo, prueba): ninguna duplicada ni sin evaluar
      const [res] = await sql`
        select count(*)::int as total, count(distinct (obra_id, modelo_id, prueba))::int as distintas,
               count(*) filter (where nivel = 'no_evaluado')::int as sin_evaluar
          from auditoria_resultados where corrida_id = ${e.corridaId}`;
      assertEquals(res.total, Number(plan.pruebas_planeadas));
      assertEquals(res.distintas, res.total);
      assertEquals(res.sin_evaluar, 0);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "Holm en SQL con 5000 pruebas en lotes de 2000 coincide con holmEnMemoria y repetir un lote no cambia nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const [creador] = await sql`insert into creadores (nombre) values ('titular holm escala') returning id`;
    const corridaId = await crearCorrida(sql);
    const modelos: string[] = [];
    try {
      // 50 obras x 50 modelos x 2 pruebas = 5000 filas de la familia
      for (let i = 0; i < 50; i++) {
        const [m] = await sql`
          insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida)
          values (${"holm-" + crypto.randomUUID()}, 'prueba', ${"m" + i}, false, 1, 1) returning id`;
        modelos.push(m.id);
      }
      await sql`
        insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
        select ${creador.id}, 'Obra holm ' || g, md5(${hexAleatorio(8)} || g::text) || md5(g::text || ${
        hexAleatorio(8)
      }), 'libre', 'lista', 1 from generate_series(1, 50) g`;
      await sql`select setseed(0.42)`;
      await sql`
        insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba, version_metodologia,
                                          n_sondeos, log_p_crudo)
        select ${corridaId}, 'simulado', ${creador.id}, o.id, m.id, pr.prueba, '1.1.0', 2,
               -- la mitad con empates (valores enteros) y la mitad continuos
               case when random() < 0.5 then -floor(random() * 30) else -random() * 60 end
          from obras o cross join unnest(${modelos}::uuid[]) as m(id)
               cross join (values ('exacta'), ('difusa')) as pr(prueba)
         where o.creador_id = ${creador.id}`;
      const [n] =
        await sql`select count(*)::int as n from auditoria_resultados where corrida_id = ${corridaId}`;
      assertEquals(n.n, 5000);

      const deps = {
        sql,
        config: (await import("./ayudas/fases.ts")).configDePrueba(),
        salidaRegistro: () => {},
        fabricaSembrador: (await import("./ayudas/fases.ts")).depsDePrueba(sql, "x").fabricaSembrador,
      };
      await sql`update auditoria_corridas set fase = 'holm_ordenar', estado = 'en_curso' where id = ${corridaId}`;
      const motor = crearMotor(deps);
      const lotes: { fase: string; pendientes: number }[] = [];
      let antes: Record<string, unknown>[] = [];
      for (let i = 0; i < 10; i++) {
        const [c] = await sql`select fase from auditoria_corridas where id = ${corridaId}`;
        if (c.fase !== "holm_ordenar" && c.fase !== "holm_ajustar") break;
        const r = await motor.avanzar(corridaId);
        lotes.push({ fase: r.fase, pendientes: r.pendientes });
        if (lotes.filter((l) => l.fase === "holm_ajustar").length === 2 && antes.length === 0) {
          // con dos lotes aplicados, repetir los rangos ya aplicados no cambia nada
          antes =
            await sql`select id, log_p_ajustado from auditoria_resultados where corrida_id = ${corridaId} order by id`;
          const [r1] = await sql`select auditoria_holm_ajustar(${corridaId}::uuid, 1, 2000) as faltan`;
          const [r2] = await sql`select auditoria_holm_ajustar(${corridaId}::uuid, 2001, 4000) as faltan`;
          assertEquals([Number(r1.faltan), Number(r2.faltan)], [1000, 1000]);
          const despues =
            await sql`select id, log_p_ajustado from auditoria_resultados where corrida_id = ${corridaId} order by id`;
          for (let k = 0; k < antes.length; k++) {
            assertEquals(despues[k].log_p_ajustado, antes[k].log_p_ajustado);
          }
        }
      }
      assert(antes.length === 5000, "no se llego a repetir lotes ya aplicados");
      assertEquals(lotes.filter((l) => l.fase === "holm_ajustar").length, Math.ceil(5000 / LOTE_RANGOS_HOLM));
      assertEquals(lotes[0].fase, "holm_ordenar");
      const [c] = await sql`select fase, holm_max_log from auditoria_corridas where id = ${corridaId}`;
      assertEquals(c.fase, "resumir");

      // comparacion con la implementacion en memoria (empates por id, igual que el desempate de SQL)
      const filas = await sql`
        select id, log_p_crudo, log_p_ajustado, rango_holm from auditoria_resultados
         where corrida_id = ${corridaId} order by id`;
      const logP: number[] = [];
      for (const f of filas) logP.push(Number(f.log_p_crudo));
      const esperado = holmEnMemoria(logP);
      let maxDif = 0;
      for (let i = 0; i < filas.length; i++) {
        assert(filas[i].log_p_ajustado !== null, "fila sin ajustar");
        const dif = Math.abs(Number(filas[i].log_p_ajustado) - esperado[i]);
        if (dif > maxDif) maxDif = dif;
      }
      assert(maxDif < 1e-9, `Holm en SQL difiere de memoria por ${maxDif}`);
      const rangos = new Set<number>();
      for (const f of filas) rangos.add(Number(f.rango_holm));
      assertEquals(rangos.size, 5000);
    } finally {
      await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await sql`delete from creadores where id = ${creador.id}`;
      await sql`delete from auditoria_modelos where id = any(${modelos}::uuid[])`;
      await sql.end();
    }
  },
});
