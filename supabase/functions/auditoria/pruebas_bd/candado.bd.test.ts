// T25 · Candado de produccion (R16.3, R4.3). Con ECO_ENTORNO=produccion el modo simulado queda cerrado (corrida,
// informe y demo) salvo con ECO_PERMITIR_SIMULADO=true; la fabrica nunca acepta el mock en una corrida real.
// Requiere BD_PRUEBAS_URL; sin ella se saltan las pruebas con base de datos.
import { assert, assertEquals, assertThrows } from "@std/assert";
import { crearCliente } from "../clientes/fabrica.ts";
import { ErrorConfiguracion } from "../clientes/tipos.ts";
import { crearManejador } from "../manejador.ts";
import { crearManejadorInforme } from "../../informe/manejador.ts";
import { ejecutarDemo } from "../herramientas/demo.ts";
import { borrarInsertados, generarPlan, insertarPlan } from "../herramientas/datos_sinteticos.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { conectar, periodoDePrueba, SIN_BD, type Sql, URL_BD } from "./ayudas/bd.ts";
import { borrarInformeSintetico, crearInformeSintetico } from "./ayudas/informe.ts";
import { llamar, LLAVE } from "./ayudas/corridas.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const PRODUCCION = { ECO_ENTORNO: "produccion" };
const PRODUCCION_CON_BANDERA = { ECO_ENTORNO: "produccion", ECO_PERMITIR_SIMULADO: "true" };

function manejador(sql: Sql, cambios: Record<string, string>) {
  const config = configDePrueba(cambios);
  return crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: { fabricaSembrador: depsDePrueba(sql, "x", config).fabricaSembrador, salidaRegistro: () => {} },
  });
}

function informe(sql: Sql, cambios: Record<string, string>) {
  return crearManejadorInforme({
    resultadoConfig: { config: configDePrueba(cambios), faltantes: [], invalidas: [] },
    sql,
    verificarJwt: () => Promise.resolve(null),
  });
}

function entornoDemo(extra: Record<string, string>): Record<string, string> {
  return {
    INGESTA_SECRET: LLAVE,
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "llave-falsa",
    SUPABASE_DB_URL: URL_BD,
    AUDITORIA_ALFA: "0.01",
    AUDITORIA_PRESUPUESTO_MAX_USD: "2.00",
    AUDITORIA_CONSENTIMIENTO_POR_DEFECTO: "opt_in",
    ECO_IDIOMA_POR_DEFECTO: "es",
    AUDITORIA_SECRETO_BAJA: "otro-secreto-falso",
    ECO_URL_PANEL: "http://localhost:3000",
    AUDITORIA_MOCK_PROBABILIDAD: "1",
    ...extra,
  };
}

async function activarMock(sql: Sql): Promise<{ id: string; previo: boolean }> {
  const previo =
    (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock' and id_modelo = 'mock-1'`)
      .length > 0;
  const [m] = await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida, limite_por_minuto)
    values ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 1000)
    on conflict (proveedor, id_modelo) do update set activo = true returning id`;
  return { id: m.id, previo };
}

Deno.test("la fabrica rechaza el mock en una corrida real en todos los entornos (la fabrica no mira la bandera)", () => {
  for (const entorno of ["desarrollo", "pruebas", "produccion"]) {
    const e = assertThrows(
      () =>
        crearCliente({ adaptador: "mock", proveedor: "eco-mock", id_modelo: "mock-1" }, { modo: "real" }, {
          entorno,
          configMock: { probabilidad: 1, semilla: 1, memoria: {} },
        }),
      ErrorConfiguracion,
    );
    assertEquals(e.codigo, "mock_no_permitido_en_real", entorno);
  }
});

Deno.test({
  name: "produccion sin bandera: corrida simulada 400, informe simulado con llave 400, demo falla",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const mock = await activarMock(sql);
    const datos = await insertarPlan(sql, generarPlan(1, 1, 3));
    const inf = await crearInformeSintetico(sql, { modo: "simulado" });
    try {
      // POST /corridas simulado
      const h = manejador(sql, PRODUCCION);
      const c = await llamar(h, "POST", "/auditoria/corridas", {
        periodo: periodoDePrueba(),
        modo: "simulado",
      });
      assertEquals([c.status, (c.cuerpo.error as { codigo: string }).codigo], [400, "modo_no_permitido"]);
      // avanzar una corrida simulada creada antes (por ejemplo, cuando la bandera estaba activa)
      const hDev = manejador(sql, {});
      const previa = await llamar(hDev, "POST", "/auditoria/corridas", {
        periodo: periodoDePrueba(),
        modo: "simulado",
      });
      const id = (previa.cuerpo.corrida as { id: string }).id;
      try {
        const a = await llamar(h, "POST", `/auditoria/corridas/${id}/avanzar`);
        assertEquals([a.status, (a.cuerpo.error as { codigo: string }).codigo], [400, "modo_no_permitido"]);
        const [k] = await sql`select fase from auditoria_corridas where id = ${id}`;
        assertEquals(k.fase, "sembrar");
      } finally {
        await sql`delete from auditoria_corridas where id = ${id}`;
      }
      // siembra simulada
      const s = await llamar(h, "POST", "/auditoria/canarios/sembrar", { modo: "simulado" });
      assertEquals([s.status, (s.cuerpo.error as { codigo: string }).codigo], [400, "modo_no_permitido"]);
      // informe simulado con la llave
      const r = await informe(sql, PRODUCCION)(
        new Request(
          `http://localhost/functions/v1/informe/v1/${
            inf.titulares[0].creadorId
          }?modo=simulado&mes=${inf.periodo}`,
          { headers: { "x-eco-ingesta-key": LLAVE } },
        ),
      );
      const cuerpo = await r.json();
      assertEquals([r.status, cuerpo.error.codigo], [400, "modo_no_permitido"]);
      // demo
      const lineas: string[] = [];
      const d = await ejecutarDemo(
        entornoDemo({ ...PRODUCCION, ECO_DEMO_CREADOR_ID: datos[0].creadorId }),
        (l) => lineas.push(l),
      );
      assertEquals(d.codigo, 1);
      assert(lineas[0].includes("produccion"));
      const [n] = await sql`
        select count(*)::int as n from auditoria_corridas c join auditoria_sondeos s on s.corrida_id = c.id
         where s.creador_id = ${datos[0].creadorId}`;
      assertEquals(n.n, 0);
    } finally {
      await borrarInformeSintetico(sql, inf);
      await borrarInsertados(sql, datos);
      if (!mock.previo) await sql`delete from auditoria_modelos where id = ${mock.id}`;
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "produccion con ECO_PERMITIR_SIMULADO=true: las tres cosas se permiten y el mock sigue fuera de las corridas reales",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const activos = await sql`select id from auditoria_modelos where activo`;
    await sql`update auditoria_modelos set activo = false where activo`;
    const mock = await activarMock(sql);
    const datos = await insertarPlan(sql, generarPlan(1, 2, 4));
    const corridas: string[] = [];
    try {
      const h = manejador(sql, PRODUCCION_CON_BANDERA);
      // demo: corrida simulada completa
      const periodo = periodoDePrueba();
      const d = await ejecutarDemo(
        entornoDemo({
          ...PRODUCCION_CON_BANDERA,
          ECO_DEMO_CREADOR_ID: datos[0].creadorId,
          ECO_DEMO_PERIODO: periodo,
        }),
        () => {},
      );
      assertEquals(d.codigo, 0);
      corridas.push(d.corridaId as string);
      // POST /corridas simulado devuelve la misma corrida (ya existe)
      const c = await llamar(h, "POST", "/auditoria/corridas", { periodo, modo: "simulado" });
      assertEquals([c.status, (c.cuerpo.corrida as { id: string }).id], [200, d.corridaId]);
      // una nueva tambien se crea
      const nueva = await llamar(h, "POST", "/auditoria/corridas", {
        periodo: periodoDePrueba(),
        modo: "simulado",
      });
      assertEquals(nueva.status, 201);
      corridas.push((nueva.cuerpo.corrida as { id: string }).id);
      // informe simulado con la llave
      const r = await informe(sql, PRODUCCION_CON_BANDERA)(
        new Request(
          `http://localhost/functions/v1/informe/v1/${datos[0].creadorId}?modo=simulado&mes=${periodo}`,
          { headers: { "x-eco-ingesta-key": LLAVE } },
        ),
      );
      const cuerpo = await r.json();
      assertEquals([r.status, cuerpo.rotulo, cuerpo.modo], [200, "SIMULACION", "simulado"]);
      // aun con la bandera, una corrida real con solo el mock activo falla con el error de la fabrica
      const real = await llamar(h, "POST", "/auditoria/corridas", {
        periodo: periodoDePrueba(),
        modo: "real",
      });
      assertEquals([real.status, (real.cuerpo.error as { codigo: string }).codigo], [
        400,
        "mock_no_permitido_en_real",
      ]);
    } finally {
      await sql`delete from auditoria_corridas where id = any(${corridas}::uuid[])`;
      await borrarInsertados(sql, datos);
      if (!mock.previo) await sql`delete from auditoria_modelos where id = ${mock.id}`;
      if (activos.length > 0) {
        await sql`update auditoria_modelos set activo = true where id = any(${
          activos.map((a) => a.id)
        }::uuid[])`;
      }
      await sql.end();
    }
  },
});
