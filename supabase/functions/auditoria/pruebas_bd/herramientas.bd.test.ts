// T12 · Datos sinteticos, seed de desarrollo y demo. Requiere BD_PRUEBAS_URL (salvo las pruebas puras).
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { borrarInsertados, generarPlan, insertarPlan } from "../herramientas/datos_sinteticos.ts";
import { ejecutarDemo } from "../herramientas/demo.ts";
import { configDePrueba } from "./ayudas/fases.ts";
import { conectar, SIN_BD, URL_BD } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const IDS_DEL_SEED = /^[abc]0000000-0000-4000-8000-/;

Deno.test("generarPlan: misma semilla, mismo plan; otra semilla, otro plan; mezcla de reglas e idiomas", () => {
  const a = generarPlan(5, 6, 42);
  assertEquals(a, generarPlan(5, 6, 42));
  assertNotEquals(a, generarPlan(5, 6, 43));
  assertEquals(a.length, 5);
  const reglas = new Set<string>();
  const idiomas = new Set<string>();
  for (const t of a) {
    assertEquals(t.obras.length, 6);
    for (const o of t.obras) {
      reglas.add(o.regla);
      idiomas.add(o.idioma);
      assert(o.parrafos.length >= 2);
    }
  }
  assert(reglas.size >= 2 && idiomas.size === 2, `${[...reglas]} ${[...idiomas]}`);
  assertEquals(generarPlan(0, 3, 1), []);
});

async function forma(sql: ReturnType<typeof conectar>, creadorIds: string[]) {
  const filas = await sql`
    select c.nombre, o.titulo, o.regla, o.idioma, o.num_fragmentos,
           (select count(*)::int from fragmentos f where f.obra_id = o.id) as fragmentos
      from obras o join creadores c on c.id = o.creador_id
     where c.id = any(${creadorIds}::uuid[])
     order by c.nombre, o.titulo`;
  const salida: string[] = [];
  for (const f of filas) {
    salida.push(`${f.nombre}|${f.titulo}|${f.regla}|${f.idioma}|${f.num_fragmentos}|${f.fragmentos}`);
  }
  return salida;
}

Deno.test({
  name: "dos ejecuciones con la misma semilla producen la misma forma de datos y ningun id fijo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const primera = await insertarPlan(sql, generarPlan(3, 4, 7));
    const segunda = await insertarPlan(sql, generarPlan(3, 4, 7));
    try {
      const idsA: string[] = [];
      const idsB: string[] = [];
      for (const t of primera) idsA.push(t.creadorId, t.userId, ...t.obras.map((o) => o.id));
      for (const t of segunda) idsB.push(t.creadorId, t.userId, ...t.obras.map((o) => o.id));
      assertEquals(idsA.length, 3 * (2 + 4));
      assertEquals(new Set([...idsA, ...idsB]).size, idsA.length + idsB.length, "hay ids repetidos");
      for (const id of [...idsA, ...idsB]) assert(!IDS_DEL_SEED.test(id), `id fijo ${id}`);
      // la forma coincide: nombres, titulos, reglas, idiomas y fragmentos
      const formaA = await forma(sql, primera.map((t) => t.creadorId));
      const formaB = await forma(sql, segunda.map((t) => t.creadorId));
      assertEquals(formaA.length, 12);
      assertEquals(formaA, formaB);
      // usuarios de Auth locales, enlazados al titular, y consentimiento activo
      const [u] = await sql`
        select count(*)::int as n from creadores c join auth.users a on a.id = c.user_id
         where c.id = any(${primera.map((t) => t.creadorId)}::uuid[])`;
      assertEquals(u.n, 3);
      const [p] = await sql`
        select count(*)::int as n from auditoria_preferencias
         where creador_id = any(${primera.map((t) => t.creadorId)}::uuid[]) and auditoria_activa`;
      assertEquals(p.n, 3);
    } finally {
      await borrarInsertados(sql, primera);
      await borrarInsertados(sql, segunda);
      await sql.end();
    }
  },
});

function entornoDemo(extra: Record<string, string> = {}): Record<string, string> {
  const c = configDePrueba();
  return {
    ECO_ENTORNO: "desarrollo",
    INGESTA_SECRET: "secreto-falso-largo",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "llave-falsa",
    SUPABASE_DB_URL: URL_BD || c.dbUrl,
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

Deno.test("demo.ts con ECO_ENTORNO=produccion o sin entorno termina con error y no toca la base", async () => {
  const lineas: string[] = [];
  for (const entorno of [{ ECO_ENTORNO: "produccion" }, { ECO_ENTORNO: "" }]) {
    lineas.length = 0;
    const r = await ejecutarDemo(
      entornoDemo({
        ...entorno,
        ECO_DEMO_CREADOR_ID: crypto.randomUUID(),
        SUPABASE_DB_URL: "postgresql://x:y@127.0.0.1:1/z",
      }),
      (l) => lineas.push(l),
    );
    assertEquals(r.codigo, 1);
    assert(lineas.length > 0 && lineas[0].startsWith("ERROR"));
  }
  // como proceso: el codigo de salida es distinto de cero
  const proc = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-env",
      "--allow-net",
      "--allow-read",
      new URL("../herramientas/demo.ts", import.meta.url).pathname,
    ],
    env: { ECO_ENTORNO: "produccion" },
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertNotEquals(proc.code, 0);
  assert(new TextDecoder().decode(proc.stdout).includes("produccion"));
});

Deno.test({
  name: "demo.ts rechaza un titular que no existe y un id mal formado",
  ...opciones,
  fn: async () => {
    const lineas: string[] = [];
    const mal = await ejecutarDemo(entornoDemo({ ECO_DEMO_CREADOR_ID: "x" }), (l) => lineas.push(l));
    assertEquals(mal.codigo, 1);
    const inexistente = await ejecutarDemo(
      entornoDemo({ ECO_DEMO_CREADOR_ID: crypto.randomUUID() }),
      (l) => lineas.push(l),
    );
    assertEquals(inexistente.codigo, 1);
  },
});

Deno.test({
  name: "demo.ts lleva una corrida simulada de un titular sintetico hasta terminada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock'`).length > 0;
    const datos = await insertarPlan(sql, generarPlan(1, 3, 11), { consentimiento: false });
    const periodo = "9998-01";
    try {
      const lineas: string[] = [];
      const r = await ejecutarDemo(
        entornoDemo({
          ECO_DEMO_CREADOR_ID: datos[0].creadorId,
          ECO_DEMO_PERIODO: periodo,
          ECO_DEMO_SEMILLA: "3",
        }),
        (l) => lineas.push(l),
      );
      assertEquals(r.codigo, 0, lineas.join("\n"));
      const [c] = await sql`select modo, estado, fase from auditoria_corridas where id = ${r.corridaId}`;
      assertEquals([c.modo, c.estado, c.fase], ["simulado", "completada", "terminada"]);
      const auditorias = await sql`
        select 1 from auditorias where obra_id = any(${datos[0].obras.map((o) => o.id)}::uuid[])`;
      assertEquals(auditorias.length, 0);
      const [v] =
        await sql`select count(*)::int as n from auditoria_resultados where corrida_id = ${r.corridaId} and visible_titular`;
      assertEquals(v.n, 0);
      // repetir la demo reutiliza la corrida terminada
      const otra = await ejecutarDemo(
        entornoDemo({ ECO_DEMO_CREADOR_ID: datos[0].creadorId, ECO_DEMO_PERIODO: periodo }),
        () => {},
      );
      assertEquals([otra.codigo, otra.corridaId], [0, r.corridaId]);
    } finally {
      await sql`delete from auditoria_corridas where periodo = ${periodo} and modo = 'simulado'`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});
