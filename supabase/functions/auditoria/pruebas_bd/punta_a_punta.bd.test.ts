// T15 · Punta a punta en modo simulado: titulares con 0, 1 y 12 obras; siembra, corrida, evaluacion, publicacion
// e informe, solo con llamadas HTTP al manejador de `auditoria` (avanzar) y al de `informe`.
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { configMockDeCorrida } from "../corridas.ts";
import { crearManejador } from "../manejador.ts";
import { crearManejadorInforme } from "../../informe/manejador.ts";
import {
  borrarInsertados,
  type InsertadoTitular,
  insertarPlan,
  type PlanObra,
} from "../herramientas/datos_sinteticos.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { conectar, periodoDePrueba, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const LLAVE = "secreto-falso-largo";

type Cuerpo = Record<string, unknown>;

function obra(i: number): PlanObra {
  return {
    titulo: `Obra de punta a punta ${i}`,
    regla: "libre",
    idioma: "es",
    parrafos: [
      `Primer parrafo de la obra ${i}, con texto suficiente para sembrar un canario al final.`,
      `Segundo parrafo de la obra ${i}, con otras palabras y otra idea distinta.`,
      `Tercer parrafo de la obra ${i}, que cierra el razonamiento del autor.`,
    ],
  };
}

async function llamar(
  h: (r: Request) => Promise<Response>,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
): Promise<{ status: number; cuerpo: Cuerpo }> {
  const r = await h(
    new Request(`http://localhost/functions/v1${ruta}`, {
      method: metodo,
      headers: { "x-eco-ingesta-key": LLAVE, "content-type": "application/json" },
      body: metodo === "GET" || cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    }),
  );
  return { status: r.status, cuerpo: await r.json() };
}

interface Corrida {
  id: string;
  periodo: string;
}

/** Crea la corrida simulada por la API y la lleva a `terminada` solo con `avanzar`. */
async function correr(
  sql: Sql,
  mock: { probabilidad: number; contaminar: boolean },
): Promise<Corrida> {
  const config = configDePrueba({ AUDITORIA_OBRAS_POR_TITULAR: "12", AUDITORIA_MAX_SONDEOS_CORRIDA: "5000" });
  const base = depsDePrueba(sql, "sin-modelo", config);
  const h = crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: {
      fabricaSembrador: base.fabricaSembrador,
      salidaRegistro: () => {},
      configMockDe: async (corridaId) => {
        const c = await configMockDeCorrida(sql, corridaId, mock.probabilidad, 9);
        if (mock.contaminar) {
          const [n] = await sql`
            select secreto from auditoria_canarios
             where corrida_id = ${corridaId} and tipo = 'control_negativo' order by id limit 1`;
          c.contaminar = n.secreto;
        }
        return c;
      },
    },
  });
  const periodo = periodoDePrueba();
  const creada = await llamar(h, "POST", "/auditoria/corridas", { periodo, modo: "simulado", semilla: 4 });
  assertEquals(creada.status, 201, JSON.stringify(creada.cuerpo));
  const id = (creada.cuerpo.corrida as { id: string }).id;
  for (let lotes = 0; lotes < 100; lotes++) {
    const r = await llamar(h, "POST", `/auditoria/corridas/${id}/avanzar`);
    assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
    if (r.cuerpo.terminada === true) return { id, periodo };
  }
  throw new Error("la corrida no termino");
}

function informe(sql: Sql) {
  const h = crearManejadorInforme({
    resultadoConfig: { config: configDePrueba(), faltantes: [], invalidas: [] },
    sql,
    verificarJwt: () => Promise.resolve(null),
  });
  return async (
    creadorId: string,
    periodo: string,
    extra = "",
  ): Promise<{ status: number; cuerpo: Cuerpo }> => {
    const r = await h(
      new Request(
        `http://localhost/functions/v1/informe/v1/${creadorId}?modo=simulado&mes=${periodo}${extra}`,
        { headers: { "x-eco-ingesta-key": LLAVE } },
      ),
    );
    return { status: r.status, cuerpo: await r.json() };
  };
}

/** Todos los resultados del titular, recorriendo las paginas de a `limite`. */
async function todos(
  pedir: ReturnType<typeof informe>,
  creadorId: string,
  periodo: string,
  limite: number,
): Promise<{ filas: Cuerpo[]; paginas: number; primera: Cuerpo }> {
  const filas: Cuerpo[] = [];
  let cursor: string | null = null;
  let primera: Cuerpo | null = null;
  let paginas = 0;
  do {
    const r = await pedir(creadorId, periodo, `&limite=${limite}${cursor ? `&cursor=${cursor}` : ""}`);
    assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
    primera ??= r.cuerpo;
    paginas++;
    for (const f of r.cuerpo.resultados as Cuerpo[]) filas.push(f);
    cursor = (r.cuerpo.pagina as Cuerpo).siguiente_cursor as string | null;
  } while (cursor !== null && paginas < 20);
  return { filas, paginas, primera: primera as Cuerpo };
}

Deno.test({
  name: "punta a punta simulado: mock 1 -> evidencia, mock 0 -> sin_hallazgos, contaminar -> invalido",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock'`).length > 0;
    const [modelo] = await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                     limite_por_minuto)
      values ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 1000)
      on conflict (proveedor, id_modelo) do update set activo = true returning id`;
    const obras12: PlanObra[] = [];
    for (let i = 1; i <= 12; i++) obras12.push(obra(i));
    const datos: InsertadoTitular[] = await insertarPlan(sql, [
      { nombre: "Titular sin obras", obras: [] },
      { nombre: "Titular con una obra", obras: [obra(100)] },
      { nombre: "Titular con doce obras", obras: obras12 },
    ]);
    const corridas: string[] = [];
    try {
      const [vacio, uno, doce] = datos;
      const pedir = informe(sql);

      // ---- mock con probabilidad 1: evidencia ----
      const c1 = await correr(sql, { probabilidad: 1, contaminar: false });
      corridas.push(c1.id);
      const e0 = await pedir(vacio.creadorId, c1.periodo);
      assertEquals(e0.status, 200);
      assertEquals([e0.cuerpo.obras_auditadas, e0.cuerpo.detecciones, e0.cuerpo.resultados], [0, 0, []]);
      assertEquals(e0.cuerpo.cobertura, { obras_elegibles: 0, obras_auditadas: 0 });
      assertEquals(e0.cuerpo.rotulo, "SIMULACION");

      const e1 = await pedir(uno.creadorId, c1.periodo);
      assertEquals([e1.cuerpo.obras_auditadas, e1.cuerpo.detecciones, e1.cuerpo.modo], [1, 1, "simulado"]);
      assertEquals((e1.cuerpo.resultados as Cuerpo[])[0].nivel, "evidencia");
      assertEquals((e1.cuerpo.controles as Cuerpo).modelos_invalidos, []);
      assertEquals((e1.cuerpo.controles as Cuerpo).positivos_detectados, 1);
      assertEquals((e1.cuerpo.controles as Cuerpo).negativos_con_deteccion, 0);

      const e12 = await todos(pedir, doce.creadorId, c1.periodo, 5);
      assertEquals(e12.paginas, 3);
      assertEquals(e12.filas.length, 12);
      assertEquals(new Set(e12.filas.map((f) => f.obra_id)).size, 12);
      for (const f of e12.filas) assertEquals(f.nivel, "evidencia");
      assertEquals([e12.primera.obras_auditadas, e12.primera.detecciones], [12, 12]);
      assertEquals((e12.primera.cobertura as Cuerpo).obras_elegibles, 12);
      assert((e12.primera.resumen as string).startsWith("SIMULACION"));

      // lo simulado no se publica: no hay filas en auditorias ni visibles para el titular
      const idsObras = [...uno.obras, ...doce.obras].map((o) => o.id);
      const [pub] =
        await sql`select count(*)::int as n from auditorias where obra_id = any(${idsObras}::uuid[])`;
      assertEquals(pub.n, 0);

      // ---- mock con probabilidad 0: sin_hallazgos ----
      const c0 = await correr(sql, { probabilidad: 0, contaminar: false });
      corridas.push(c0.id);
      const s12 = await todos(pedir, doce.creadorId, c0.periodo, 50);
      assertEquals(s12.filas.length, 12);
      for (const f of s12.filas) {
        assertEquals([f.nivel, f.canario_detectado, f.p_crudo], ["sin_hallazgos", false, 1]);
      }
      assertEquals(s12.primera.detecciones, 0);
      assert((s12.primera.resumen as string).includes("No se encontró evidencia"));
      assert((s12.primera.resumen as string).includes("no prueba"));

      // ---- mock contaminado: el modelo queda invalido ----
      const cc = await correr(sql, { probabilidad: 1, contaminar: true });
      corridas.push(cc.id);
      const i12 = await todos(pedir, doce.creadorId, cc.periodo, 50);
      assertEquals(i12.filas.length, 12);
      for (const f of i12.filas) assertEquals([f.nivel, f.p_crudo, f.p_ajustado], ["invalido", 1, 1]);
      assertEquals(i12.primera.detecciones, 0);
      assertEquals((i12.primera.controles as Cuerpo).modelos_invalidos, ["eco-mock/mock-1"]);
      assert((i12.primera.controles as Cuerpo).negativos_con_deteccion as number > 0);
      const [alerta] = await sql`
        select count(*)::int as n from auditoria_alertas where corrida_id = ${cc.id} and tipo = 'control_negativo'`;
      assertEquals(alerta.n, 1);

      // las tres corridas son independientes y cada una quedo terminada
      const estados =
        await sql`select estado, fase, modo from auditoria_corridas where id = any(${corridas}::uuid[])`;
      for (const e of estados) {
        assertEquals([e.estado, e.fase, e.modo], ["completada", "terminada", "simulado"]);
      }
      void modelo;
    } finally {
      await sql`delete from auditoria_corridas where id = any(${corridas}::uuid[])`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});
