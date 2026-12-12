// T10d · Fases resumir, cerrar y publicar, y endpoints de `auditoria` (design §10; R4, R7.2, R12.1, R13).
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { configMockDeCorrida } from "../corridas.ts";
import { crearManejador } from "../manejador.ts";
import type { ConfigAuditoria } from "../config.ts";
import {
  borrarEscenarioFases,
  configDePrueba,
  crearEscenarioFases,
  depsDePrueba,
  type EscenarioFases,
} from "./ayudas/fases.ts";
import {
  borrarEscenario,
  codigoDeError,
  conectar,
  crearEscenario,
  hexAleatorio,
  periodoDePrueba,
  SIN_BD,
  type Sql,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const LLAVE = "secreto-falso-largo";

interface OpcionesManejador {
  config?: ConfigAuditoria;
  modelosIds?: string[];
  probabilidadMock?: number;
  contarMock?: { llamadas: number };
}

function manejadorDe(sql: Sql, o: OpcionesManejador = {}) {
  const config = o.config ?? configDePrueba();
  const base = depsDePrueba(sql, "sin-modelo", config);
  return crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: {
      fabricaSembrador: base.fabricaSembrador,
      modelosIds: o.modelosIds,
      salidaRegistro: () => {},
      configMockDe: (corridaId) => {
        if (o.contarMock) o.contarMock.llamadas++;
        return configMockDeCorrida(sql, corridaId, o.probabilidadMock ?? 1, 7);
      },
    },
  });
}

async function llamar(
  h: (req: Request) => Promise<Response>,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  llave: string | null = LLAVE,
): Promise<{ status: number; cuerpo: Record<string, unknown> }> {
  const cabeceras: Record<string, string> = { "content-type": "application/json" };
  if (llave !== null) cabeceras["x-eco-ingesta-key"] = llave;
  const r = await h(
    new Request(`http://localhost/functions/v1/auditoria${ruta}`, {
      method: metodo,
      headers: cabeceras,
      body: cuerpo === undefined || metodo === "GET" ? undefined : JSON.stringify(cuerpo),
    }),
  );
  return { status: r.status, cuerpo: await r.json() };
}

async function modeloMock(sql: Sql): Promise<string> {
  const [m] = await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values (${"mock-" + crypto.randomUUID()}, 'mock', 'mock-1', true, 0.1, 0.4, 1000)
    returning id`;
  return m.id;
}

/** Escenario de titulares + un modelo mock activo; el modelo `prueba` del escenario se desactiva. */
async function prepararSimulado(sql: Sql) {
  const e = await crearEscenarioFases(sql, "simulado");
  await sql`update auditoria_modelos set activo = false where id = ${e.modeloId}`;
  const mock = await modeloMock(sql);
  return { e, mock };
}

async function limpiarSimulado(sql: Sql, e: EscenarioFases, mock: string, corridas: string[] = []) {
  await sql`delete from auditoria_corridas where id = any(${corridas}::uuid[])`;
  await borrarEscenarioFases(sql, e);
  await sql`delete from auditoria_modelos where id = ${mock}`;
}

Deno.test({
  name: "sin llave o con una llave incorrecta responde 401 en todas las rutas",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    try {
      const h = manejadorDe(sql);
      const id = crypto.randomUUID();
      const rutas: Array<[string, string]> = [
        ["POST", "/corridas"],
        ["GET", `/corridas/${id}`],
        ["POST", `/corridas/${id}/avanzar`],
        ["POST", "/canarios/sembrar"],
        ["POST", "/canarios/retirar"],
      ];
      for (const [metodo, ruta] of rutas) {
        for (const llave of [null, "incorrecta", LLAVE + "x", ""]) {
          const r = await llamar(h, metodo, ruta, {}, llave);
          assertEquals(r.status, 401, `${metodo} ${ruta} con llave ${llave}`);
          assertEquals((r.cuerpo.error as { codigo: string }).codigo, "no_autenticado");
        }
      }
      // sin configuracion valida: 500 con nombres, sin valores
      const roto = crearManejador({
        resultadoConfig: { config: null, faltantes: ["INGESTA_SECRET"], invalidas: [] },
        sql,
        motor: { fabricaSembrador: depsDePrueba(sql, "x").fabricaSembrador },
      });
      const r = await llamar(roto, "POST", "/corridas", {});
      assertEquals(r.status, 500);
      assertEquals((r.cuerpo.error as { codigo: string }).codigo, "configuracion_invalida");
    } finally {
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "con el mock, una corrida simulada llega a terminada solo con avanzar; no escribe en auditorias ni marca visible_titular",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const { e, mock } = await prepararSimulado(sql);
    const contar = { llamadas: 0 };
    let corridaId = "";
    try {
      const h = manejadorDe(sql, { modelosIds: [mock], contarMock: contar });
      const periodo = periodoDePrueba();
      const creada = await llamar(h, "POST", "/corridas", { periodo, modo: "simulado", semilla: 5 });
      assertEquals(creada.status, 201);
      const corrida = creada.cuerpo.corrida as Record<string, unknown>;
      corridaId = corrida.id as string;
      assertEquals([corrida.modo, corrida.rotulo, corrida.estado, corrida.fase], [
        "simulado",
        "SIMULACION",
        "programada",
        "sembrar",
      ]);
      const otra = await llamar(h, "POST", "/corridas", { periodo, modo: "simulado" });
      assertEquals(otra.status, 200);
      assertEquals((otra.cuerpo.corrida as { id: string }).id, corridaId);

      let terminada = false;
      let lotes = 0;
      for (; lotes < 60 && !terminada; lotes++) {
        const r = await llamar(h, "POST", `/corridas/${corridaId}/avanzar`);
        assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
        terminada = r.cuerpo.terminada === true;
      }
      assert(terminada, "la corrida no llego a terminada");

      const d = await llamar(h, "GET", `/corridas/${corridaId}`);
      assertEquals(d.status, 200);
      assertEquals([d.cuerpo.estado, d.cuerpo.fase, d.cuerpo.terminada], ["completada", "terminada", true]);
      assertEquals(d.cuerpo.sondeos, { ok: 9 });
      assertEquals(d.cuerpo.alertas, 0);
      assert(!JSON.stringify(d.cuerpo).includes("secreto"));

      const auditorias = await sql`select 1 from auditorias where obra_id in (${e.obraLibre}, ${e.obraPago})`;
      assertEquals(auditorias.length, 0);
      const visibles = await sql`
        select 1 from auditoria_resultados where corrida_id = ${corridaId} and visible_titular`;
      assertEquals(visibles.length, 0);
      const niveles = await sql`select nivel from auditoria_resultados where corrida_id = ${corridaId}`;
      assertEquals(niveles.map((n) => n.nivel), ["evidencia", "evidencia"]);

      // repetir avanzar sobre una corrida terminada no llama al modelo ni cambia el costo
      const llamadas = contar.llamadas;
      const [antes] = await sql`select costo_usd from auditoria_corridas where id = ${corridaId}`;
      const otraVez = await llamar(h, "POST", `/corridas/${corridaId}/avanzar`);
      assertEquals([otraVez.status, otraVez.cuerpo.terminada], [200, true]);
      assertEquals(contar.llamadas, llamadas);
      const [despues] = await sql`select costo_usd from auditoria_corridas where id = ${corridaId}`;
      assertEquals(despues.costo_usd, antes.costo_usd);
    } finally {
      await limpiarSimulado(sql, e, mock, corridaId ? [corridaId] : []);
      await sql.end();
    }
  },
});

Deno.test({
  name: "publicacion real sin mock: una corrida real preparada en la base avanza hasta terminada y publica",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql, { modo: "real" });
    const [obra2] = await sql`
      insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
      values (${e.creadorId}, 'segunda obra', ${hexAleatorio()}, 'libre', 'lista', 1) returning id`;
    const [modelo2] = await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida)
      values (${"real-" + crypto.randomUUID()}, 'openai_compatible', 'm2', false, 1, 2) returning id`;
    try {
      // 2 obras x 2 modelos, ya evaluadas y ajustadas; una prueba con evidencia
      const obras = [e.obraId, obra2.id];
      const modelos = [e.modeloId, modelo2.id];
      for (const o of obras) {
        for (const m of modelos) {
          const evidencia = o === e.obraId && m === e.modeloId;
          await sql`
            insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                              version_metodologia, n_sondeos, k_detecciones, log_p_crudo,
                                              p_crudo, log_p_ajustado, p_ajustado, evaluado_en)
            values (${e.corridaId}, 'real', ${e.creadorId}, ${o}, ${m}, 'exacta', '1.0.0', 2,
                    ${evidencia ? 2 : 0}, ${evidencia ? -90 : 0}, ${evidencia ? Math.exp(-90) : 1},
                    ${evidencia ? -88 : 0}, ${evidencia ? Math.exp(-88) : 1}, now())`;
        }
      }
      await sql`select auditoria_preregistrar(${e.corridaId}::uuid)`;
      await sql`update auditoria_corridas set fase = 'resumir', cursor_fase = null where id = ${e.corridaId}`;

      const h = manejadorDe(sql);
      let terminada = false;
      for (let lotes = 0; lotes < 10 && !terminada; lotes++) {
        const r = await llamar(h, "POST", `/corridas/${e.corridaId}/avanzar`);
        assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
        terminada = r.cuerpo.terminada === true;
      }
      assert(terminada);
      const [c] =
        await sql`select estado, fase, terminada_en from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c.estado, c.fase], ["completada", "terminada"]);
      assertNotEquals(c.terminada_en, null);

      const filas = await sql`
        select r.nivel, r.visible_titular, r.auditoria_id, a.canario_detectado, a.umbral
          from auditoria_resultados r left join auditorias a on a.id = r.auditoria_id
         where r.corrida_id = ${e.corridaId} order by r.log_p_crudo`;
      assertEquals(filas.length, 4);
      assertEquals(filas.map((f) => f.nivel), [
        "evidencia",
        "sin_hallazgos",
        "sin_hallazgos",
        "sin_hallazgos",
      ]);
      for (const f of filas) {
        assertEquals(f.visible_titular, true);
        assertNotEquals(f.auditoria_id, null);
      }
      assertEquals(filas.map((f) => f.canario_detectado), [true, false, false, false]);
      const [n] = await sql`select count(*)::int as n from auditorias where obra_id = any(${obras}::uuid[])`;
      assertEquals(n.n, 4);

      // publicar de nuevo no duplica
      const otraVez = await llamar(h, "POST", `/corridas/${e.corridaId}/avanzar`);
      assertEquals(otraVez.cuerpo.terminada, true);
      const [n2] = await sql`select count(*)::int as n from auditorias where obra_id = any(${obras}::uuid[])`;
      assertEquals(n2.n, 4);
    } finally {
      await borrarEscenario(sql, e);
      await sql`delete from auditoria_modelos where id = ${modelo2.id}`;
      await sql.end();
    }
  },
});

Deno.test({
  name: "POST /corridas con modo real y solo el mock activo falla con el error de la fabrica",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const { e, mock } = await prepararSimulado(sql);
    try {
      const h = manejadorDe(sql);
      const r = await llamar(h, "POST", "/corridas", { periodo: periodoDePrueba(), modo: "real" });
      assertEquals(r.status, 400);
      assertEquals((r.cuerpo.error as { codigo: string }).codigo, "mock_no_permitido_en_real");
      const sin = await sql`select 1 from auditoria_corridas where modo = 'real' and periodo < '2000'`;
      assertEquals(sin.length, 0);

      // sin ningun modelo activo
      await sql`update auditoria_modelos set activo = false where id = ${mock}`;
      const r2 = await llamar(h, "POST", "/corridas", { periodo: periodoDePrueba(), modo: "real" });
      assertEquals([r2.status, (r2.cuerpo.error as { codigo: string }).codigo], [400, "sin_modelos_activos"]);
    } finally {
      await limpiarSimulado(sql, e, mock);
      await sql.end();
    }
  },
});

Deno.test({
  name: "POST /corridas valida parametros y el modo simulado queda cerrado en produccion",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const { e, mock } = await prepararSimulado(sql);
    try {
      const h = manejadorDe(sql);
      for (
        const cuerpo of [{}, { periodo: "2026-13", modo: "real" }, { periodo: "2026-12", modo: "x" }, {
          periodo: "2026-12",
          modo: "simulado",
          semilla: -1,
        }]
      ) {
        const r = await llamar(h, "POST", "/corridas", cuerpo);
        assertEquals([r.status, (r.cuerpo.error as { codigo: string }).codigo], [400, "parametro_invalido"]);
      }
      const prod = manejadorDe(sql, { config: configDePrueba({ ECO_ENTORNO: "produccion" }) });
      const r = await llamar(prod, "POST", "/corridas", { periodo: periodoDePrueba(), modo: "simulado" });
      assertEquals([r.status, (r.cuerpo.error as { codigo: string }).codigo], [400, "modo_no_permitido"]);
      const r2 = await llamar(prod, "POST", "/canarios/sembrar", { modo: "simulado" });
      assertEquals([r2.status, (r2.cuerpo.error as { codigo: string }).codigo], [400, "modo_no_permitido"]);

      assertEquals((await llamar(h, "GET", "/corridas/no-es-uuid")).status, 400);
      assertEquals((await llamar(h, "GET", `/corridas/${crypto.randomUUID()}`)).status, 404);
      assertEquals((await llamar(h, "POST", `/corridas/${crypto.randomUUID()}/avanzar`)).status, 404);
      assertEquals((await llamar(h, "GET", "/nada")).status, 404);
    } finally {
      await limpiarSimulado(sql, e, mock);
      await sql.end();
    }
  },
});

Deno.test({
  name: "avanzar con otro lote activo responde 409 lote_en_curso",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const { e, mock } = await prepararSimulado(sql);
    let id = "";
    try {
      const h = manejadorDe(sql, { modelosIds: [mock] });
      const creada = await llamar(h, "POST", "/corridas", { periodo: periodoDePrueba(), modo: "simulado" });
      id = (creada.cuerpo.corrida as { id: string }).id;
      await sql`select auditoria_tomar_lote(${id}::uuid, ${crypto.randomUUID()}::uuid, 60)`;
      const r = await llamar(h, "POST", `/corridas/${id}/avanzar`);
      assertEquals([r.status, (r.cuerpo.error as { codigo: string }).codigo], [409, "lote_en_curso"]);
    } finally {
      await limpiarSimulado(sql, e, mock, id ? [id] : []);
      await sql.end();
    }
  },
});

Deno.test({
  name: "POST /canarios/sembrar y /canarios/retirar siembran por lotes y restauran el fragmento",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      const h = manejadorDe(sql);
      const [original] = await sql`
        select contenido from fragmentos where obra_id = ${e.obraLibre} order by orden limit 1 offset 1`;
      let cursor: string | null = null;
      let sembradas = 0;
      for (let i = 0; i < 20; i++) {
        const r = await llamar(h, "POST", "/canarios/sembrar", { modo: "real", cursor });
        assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
        sembradas += Number(r.cuerpo.sembradas);
        cursor = r.cuerpo.cursor as string | null;
        if (r.cuerpo.terminada === true) break;
      }
      assert(sembradas >= 2, "debia sembrar las dos obras del titular con consentimiento");
      const [libre] = await sql`select canario from obras where id = ${e.obraLibre}`;
      assertNotEquals(libre.canario, null);
      const [sin] = await sql`select canario from obras where id = ${e.obraSinConsentimiento}`;
      assertEquals(sin.canario, null);

      const quitado = await llamar(h, "POST", "/canarios/retirar", { obra_id: e.obraLibre });
      assertEquals([quitado.status, quitado.cuerpo.estado], [200, "retirado"]);
      const [despues] = await sql`select canario from obras where id = ${e.obraLibre}`;
      assertEquals(despues.canario, null);
      const [fragmento] = await sql`
        select contenido from fragmentos where obra_id = ${e.obraLibre} order by orden limit 1 offset 1`;
      assertEquals(fragmento.contenido, original.contenido);
      const otra = await llamar(h, "POST", "/canarios/retirar", { obra_id: e.obraLibre });
      assertEquals(otra.cuerpo.estado, "sin_canario");
      assertEquals((await llamar(h, "POST", "/canarios/retirar", { obra_id: "x" })).status, 400);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "cerrar fija parcial, abortada_presupuesto o cancelada segun la corrida",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "simulado");
    const extra: string[] = [];
    try {
      const h = manejadorDe(sql);
      // se prepara una corrida vacia en fase cerrar para cada caso
      const casos: Array<[string, string]> = [
        ["parcial", "error"],
        ["abortada_presupuesto", "pendiente"],
        ["cancelada", "ok"],
        ["completada", "ok"],
      ];
      for (const [esperado, estadoSondeo] of casos) {
        // el periodo es aleatorio y puede repetirse con otra corrida de prueba: se reintenta
        let c: { id: string } | undefined;
        for (let intento = 0; intento < 20 && !c; intento++) {
          try {
            [c] = await sql`
              insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                              presupuesto_max_usd, pct_max_por_titular, fase, cancelacion_pedida)
              values (${periodoDePrueba()}, 'simulado', 0.01, 1, 'h', '1.0.0', 2, 100, 'preregistrar',
                      ${esperado === "cancelada"}) returning id`;
          } catch (err) {
            if ((err as { code?: string }).code !== "23505") throw err; // periodo repetido: otro intento
          }
        }
        if (!c) throw new Error("no se pudo crear una corrida de prueba");
        extra.push(c.id);
        await sql`
          insert into auditoria_sondeos (corrida_id, modo, clave_idempotencia, modelo_id, tipo, idioma, hash_prompt,
                                         cota_usd)
          values (${c.id}, 'simulado', ${crypto.randomUUID()}, ${e.modeloId}, 'control_positivo', 'es', ${hexAleatorio()}, 0.01)`;
        await sql`select auditoria_preregistrar(${c.id}::uuid)`;
        await sql`update auditoria_sondeos set estado = ${estadoSondeo} where corrida_id = ${c.id}`;
        await sql`update auditoria_corridas set fase = 'cerrar' where id = ${c.id}`;
        const r = await llamar(h, "POST", `/corridas/${c.id}/avanzar`);
        assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
        const [despues] = await sql`select estado, fase from auditoria_corridas where id = ${c.id}`;
        assertEquals(despues.estado, esperado);
        assertEquals(despues.fase, esperado === "cancelada" ? "terminada" : "publicar");
        const [alertas] =
          await sql`select count(*)::int as n from auditoria_alertas where corrida_id = ${c.id}`;
        assertEquals(alertas.n, esperado === "parcial" || esperado === "abortada_presupuesto" ? 1 : 0);
      }
      assertEquals(await codigoDeError(() => sql`select 1`), null);
    } finally {
      await sql`delete from auditoria_corridas where id = any(${extra}::uuid[])`;
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});
