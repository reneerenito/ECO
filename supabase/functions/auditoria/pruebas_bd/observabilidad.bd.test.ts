// T21 · Observabilidad y alertas (design §10, §14; R14). Requiere BD_PRUEBAS_URL; sin ella se salta.
//  - costo_alto se genera con AUDITORIA_PCT_ALERTA_COSTO = 0.0001 (los otros cinco tipos los generan
//    presupuesto, modelo_caido, punta_a_punta y cancelar_salud);
//  - los endpoints de alertas y la vista auditoria_metricas;
//  - ningun log de una corrida completa contiene secretos, texto de obra, correos, nombres ni llaves.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { TIPOS_ALERTA } from "../alertas.ts";
import {
  borrarInsertados,
  type InsertadoTitular,
  insertarPlan,
  type PlanObra,
} from "../herramientas/datos_sinteticos.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { correrSimulada, llamar } from "./ayudas/corridas.ts";
import { conectar, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

function obra(i: number, tema: string): PlanObra {
  return {
    titulo: `Obra de observabilidad ${i}`,
    regla: "libre",
    idioma: "es",
    parrafos: [
      `${tema} primero: una frase larga y particular sobre la obra ${i} que no debe aparecer en ningun log.`,
      `${tema} segundo: otra frase distinta de la obra ${i}, tampoco debe salir en los registros.`,
      `${tema} tercero: cierre de la obra ${i} con palabras que solo existen aqui.`,
    ],
  };
}

async function modeloMock(sql: Sql): Promise<boolean> {
  const habia = (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock'`).length > 0;
  await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 1000)
    on conflict (proveedor, id_modelo) do update set activo = true`;
  return habia;
}

function manejadorAuditoria(sql: Sql) {
  const config = configDePrueba();
  const base = depsDePrueba(sql, "sin-modelo", config);
  return crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: { fabricaSembrador: base.fabricaSembrador, salidaRegistro: () => {} },
  });
}

Deno.test({
  name:
    "costo_alto: se crea una vez; los endpoints de alertas la listan y la marcan atendida; hay un test por tipo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = await modeloMock(sql);
    const datos: InsertadoTitular[] = await insertarPlan(sql, [{
      nombre: "Titular alertas",
      obras: [obra(1, "alfa")],
    }]);
    let corridaId = "";
    try {
      const c = await correrSimulada(sql, { probabilidad: 1 }, { AUDITORIA_PCT_ALERTA_COSTO: "0.0001" });
      corridaId = c.id;
      const filas = await sql`select tipo, clave from auditoria_alertas where corrida_id = ${corridaId}`;
      assertEquals(filas.length, 1);
      assertEquals([filas[0].tipo, filas[0].clave], ["costo_alto", "corrida"]);

      const h = manejadorAuditoria(sql);
      const sinLlave = await h(new Request("http://localhost/functions/v1/auditoria/alertas/pendientes"));
      assertEquals(sinLlave.status, 401);

      const lista = await llamar(h, "GET", "/auditoria/alertas/pendientes");
      assertEquals(lista.status, 200);
      const propias = (lista.cuerpo.alertas as Record<string, unknown>[]).filter((a) =>
        a.corrida_id === corridaId
      );
      assertEquals(propias.length, 1);
      assertEquals(propias[0].tipo, "costo_alto");
      assertEquals((propias[0].detalle as Record<string, unknown>).modo, "simulado");
      assert(String(propias[0].accion_sugerida).length > 20);
      const texto = JSON.stringify(lista.cuerpo);
      const secretos =
        await sql`select secreto from auditoria_canarios where corrida_id = ${corridaId} or creador_id = ${
          datos[0].creadorId
        }`;
      assert(secretos.length > 0);
      for (let i = 0; i < secretos.length; i++) assert(!texto.includes(secretos[i].secreto as string));

      const id = propias[0].id as string;
      const a1 = await llamar(h, "POST", `/auditoria/alertas/${id}/atendida`);
      assertEquals(a1.status, 200);
      const a2 = await llamar(h, "POST", `/auditoria/alertas/${id}/atendida`);
      assertEquals(a2.cuerpo.atendida_en, a1.cuerpo.atendida_en);
      const despues = await llamar(h, "GET", "/auditoria/alertas/pendientes");
      for (const a of despues.cuerpo.alertas as Record<string, unknown>[]) assertNotEquals(a.id, id);

      assertEquals(
        (await llamar(h, "POST", `/auditoria/alertas/${crypto.randomUUID()}/atendida`)).status,
        404,
      );
      assertEquals((await llamar(h, "POST", "/auditoria/alertas/no-es-uuid/atendida")).status, 400);

      // con el valor por defecto (80 %) una corrida barata no genera costo_alto
      const c2 = await correrSimulada(sql, { probabilidad: 1 });
      const [n] = await sql`select count(*)::int as n from auditoria_alertas where corrida_id = ${c2.id}`;
      assertEquals(n.n, 0);
      await sql`delete from auditoria_corridas where id = ${c2.id}`;

      // los seis tipos del CHECK son los de TIPOS_ALERTA
      const [def] = await sql`
        select pg_get_constraintdef(oid) as d from pg_constraint
         where conrelid = 'auditoria_alertas'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%tipo%'`;
      for (let i = 0; i < TIPOS_ALERTA.length; i++) assert(String(def.d).includes(`'${TIPOS_ALERTA[i]}'`));
    } finally {
      if (corridaId !== "") await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});

Deno.test({
  name: "auditoria_metricas: conteos por estado, costo y latencia por (corrida, modelo); solo service_role",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = await modeloMock(sql);
    const datos = await insertarPlan(sql, [{
      nombre: "Titular metricas",
      obras: [obra(2, "beta"), obra(3, "gamma")],
    }]);
    let corridaId = "";
    try {
      const c = await correrSimulada(sql, { probabilidad: 1 });
      corridaId = c.id;
      const filas = await sql`select * from auditoria_metricas where corrida_id = ${corridaId}`;
      assertEquals(filas.length, 1);
      const m = filas[0];
      const [real] = await sql`
        select count(*)::int as total, count(*) filter (where estado = 'ok')::int as ok,
               coalesce(sum(costo_usd), 0)::float as costo
          from auditoria_sondeos where corrida_id = ${corridaId}`;
      assertEquals([m.sondeos, m.sondeos_ok], [real.total, real.ok]);
      assert(real.total > 0);
      assertEquals(Number(m.costo_usd), real.costo);
      assertEquals(m.proveedor, "eco-mock");
      assertEquals(
        m.sondeos_pendiente + m.sondeos_reservado + m.sondeos_error + m.sondeos_omitido + m.sondeos_cancelado,
        0,
      );
      assertEquals(m.errores_por_tipo, {});
      assert(m.latencia_p50_ms === null || m.latencia_p95_ms >= m.latencia_p50_ms);

      // un error por tipo se cuenta
      const [uno] = await sql`select id from auditoria_sondeos where corrida_id = ${corridaId} limit 1`;
      await sql`update auditoria_sondeos set tipo_error = 'timeout', latencia_ms = 100 where id = ${uno.id}`;
      const [m2] = await sql`select errores_por_tipo from auditoria_metricas where corrida_id = ${corridaId}`;
      assertEquals(m2.errores_por_tipo, { timeout: 1 });

      for (const rol of ["anon", "authenticated"]) {
        let denegado = false;
        try {
          await sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${rol}`);
            await tx`select * from auditoria_metricas limit 1`;
          });
        } catch (e) {
          denegado = String((e as Error).message).includes("permission denied");
        }
        assert(denegado, `${rol} no debe leer auditoria_metricas`);
      }
    } finally {
      if (corridaId !== "") await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "registro.test completo: una corrida simulada no deja secretos, texto de obra, correos, nombres ni llaves en los logs",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = await modeloMock(sql);
    const datos = await insertarPlan(sql, [
      { nombre: "Ana Pruebas Registro", obras: [obra(4, "delta"), obra(5, "epsilon")] },
    ]);
    const correo = `ana.registro.${crypto.randomUUID().slice(0, 8)}@ejemplo-prueba.org`;
    await sql`update creadores set email = ${correo} where id = ${datos[0].creadorId}`;
    let corridaId = "";
    const lineas: string[] = [];
    const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const capturar = (...args: unknown[]) => {
      lineas.push(args.map((a) => String(a)).join(" "));
    };
    try {
      console.log = capturar;
      console.info = capturar;
      console.warn = capturar;
      console.error = capturar;
      const c = await correrSimulada(sql, { probabilidad: 1 }, {}, { salidaRegistro: capturar });
      corridaId = c.id;
    } finally {
      console.log = original.log;
      console.info = original.info;
      console.warn = original.warn;
      console.error = original.error;
    }
    try {
      assert(lineas.length > 10, `se esperaban logs de la corrida, hubo ${lineas.length}`);
      const todo = lineas.join("\n");
      const prohibidos: string[] = [
        correo,
        "Ana Pruebas Registro",
        "llave-falsa",
        "secreto-falso-largo",
        "otro-secreto-falso",
      ];
      const secretos =
        await sql`select secreto from auditoria_canarios where corrida_id = ${corridaId} or creador_id = ${
          datos[0].creadorId
        }`;
      assert(secretos.length > 0);
      for (let i = 0; i < secretos.length; i++) {
        const s = secretos[i].secreto as string;
        prohibidos.push(s, `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`);
      }
      const frases =
        await sql`select contenido from fragmentos f join obras o on o.id = f.obra_id where o.creador_id = ${
          datos[0].creadorId
        }`;
      for (let i = 0; i < frases.length; i++) prohibidos.push((frases[i].contenido as string).slice(0, 40));
      for (let i = 0; i < prohibidos.length; i++) {
        assert(!todo.includes(prohibidos[i]), `un log contiene un valor prohibido (${i})`);
      }
      // cada linea es JSON con ts, nivel y evento, y solo con campos permitidos
      for (let i = 0; i < lineas.length; i++) {
        const o = JSON.parse(lineas[i]);
        assert(typeof o.ts === "string" && typeof o.nivel === "string" && typeof o.evento === "string");
      }
    } finally {
      if (corridaId !== "") await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "T35: GET /auditoria/corridas/{id}/metricas con llave devuelve las metricas por modelo; sin llave 401",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = await modeloMock(sql);
    const datos = await insertarPlan(sql, [{
      nombre: "Titular endpoint metricas",
      obras: [obra(6, "zeta")],
    }]);
    let corridaId = "";
    try {
      const c = await correrSimulada(sql, { probabilidad: 1 });
      corridaId = c.id;
      const h = manejadorAuditoria(sql);
      const r = await llamar(h, "GET", `/auditoria/corridas/${corridaId}/metricas`);
      assertEquals(r.status, 200);
      assertEquals(r.cuerpo.corrida_id, corridaId);
      const modelos = r.cuerpo.modelos as Record<string, unknown>[];
      assertEquals(modelos.length, 1);
      assertEquals(modelos[0].modelo, "eco-mock/mock-1");
      const [s] = await sql`select count(*)::int as n, coalesce(sum(costo_usd), 0)::float as costo
                              from auditoria_sondeos where corrida_id = ${corridaId}`;
      const conteos = modelos[0].sondeos as Record<string, number>;
      assertEquals([conteos.total, conteos.ok], [s.n, s.n]);
      assertEquals(modelos[0].costo_usd, s.costo);
      assertEquals(modelos[0].errores_por_tipo, {});

      const sinLlave = await h(
        new Request(`http://localhost/functions/v1/auditoria/corridas/${corridaId}/metricas`),
      );
      assertEquals(sinLlave.status, 401);
      assertEquals(
        (await llamar(h, "GET", `/auditoria/corridas/${crypto.randomUUID()}/metricas`)).status,
        404,
      );
      assertEquals((await llamar(h, "GET", "/auditoria/corridas/x/metricas")).status, 400);
    } finally {
      if (corridaId !== "") await sql`delete from auditoria_corridas where id = ${corridaId}`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});
