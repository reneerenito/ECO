// T2 · Preregistro inmutable y permisos de las funciones auditoria_* (design §5.3, R6).
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  borrarEscenario,
  codigoDeError,
  conectar,
  crearCorrida,
  crearEscenario,
  crearResultado,
  crearSondeo,
  sha256Hex,
  SIN_BD,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

Deno.test({
  name: "preregistrar fija hash de prompts, conteos, fecha y estado en_curso",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const resultado = await crearResultado(sql, e);
      const s1 = await crearSondeo(sql, e, { clave: "b", resultadoId: resultado });
      const s2 = await crearSondeo(sql, e, { clave: "a", resultadoId: resultado });
      const s3 = await crearSondeo(sql, e, { clave: "c", tipo: "control_positivo" });

      const [antes] =
        await sql`select estado, preregistrada_en from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(antes.estado, "programada");
      assertEquals(antes.preregistrada_en, null);

      const [c] = await sql`select * from auditoria_preregistrar(${e.corridaId})`;
      // concatenación de hash_prompt por clave_idempotencia (a, b, c), sin separador
      const esperado = await sha256Hex(s2.hashPrompt + s1.hashPrompt + s3.hashPrompt);
      assertEquals(c.hash_prompts, esperado);
      assertEquals(c.sondeos_planeados, 3);
      assertEquals(c.pruebas_planeadas, 1);
      assertEquals(c.estado, "en_curso");
      assert(c.preregistrada_en instanceof Date);
      assert(c.iniciada_en instanceof Date);
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "preregistrar dos veces no cambia nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      await crearSondeo(sql, e);
      const [primera] = await sql`select * from auditoria_preregistrar(${e.corridaId})`;
      const [segunda] = await sql`select * from auditoria_preregistrar(${e.corridaId})`;
      assertEquals(segunda.hash_prompts, primera.hash_prompts);
      assertEquals(segunda.sondeos_planeados, primera.sondeos_planeados);
      assertEquals(segunda.preregistrada_en.getTime(), primera.preregistrada_en.getTime());
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "una corrida vacia tambien se preregistra (hash de la cadena vacia, 0 y 0)",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const [c] = await sql`select * from auditoria_preregistrar(${e.corridaId})`;
      assertEquals(c.hash_prompts, await sha256Hex(""));
      assertEquals(c.sondeos_planeados, 0);
      assertEquals(c.pruebas_planeadas, 0);
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "los campos del preregistro son inmutables; los de operacion no",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      await crearSondeo(sql, e);
      await sql`select auditoria_preregistrar(${e.corridaId})`;
      const id = e.corridaId;
      const cambios: Array<[string, () => Promise<unknown>]> = [
        ["alfa", () => sql`update auditoria_corridas set alfa = 0.05 where id = ${id}`],
        ["semilla", () => sql`update auditoria_corridas set semilla = 7 where id = ${id}`],
        [
          "hash_configuracion",
          () => sql`update auditoria_corridas set hash_configuracion = 'x' where id = ${id}`,
        ],
        [
          "version_metodologia",
          () => sql`update auditoria_corridas set version_metodologia = '9' where id = ${id}`,
        ],
        [
          "creada_en",
          () => sql`update auditoria_corridas set creada_en = now() - interval '1 day' where id = ${id}`,
        ],
        ["periodo", () => sql`update auditoria_corridas set periodo = '1999-01' where id = ${id}`],
        ["modo", () => sql`update auditoria_corridas set modo = 'real' where id = ${id}`],
        ["hash_prompts", () => sql`update auditoria_corridas set hash_prompts = 'x' where id = ${id}`],
        [
          "hash_prompts a null",
          () => sql`update auditoria_corridas set hash_prompts = null where id = ${id}`,
        ],
        [
          "sondeos_planeados",
          () => sql`update auditoria_corridas set sondeos_planeados = 99 where id = ${id}`,
        ],
        [
          "pruebas_planeadas",
          () => sql`update auditoria_corridas set pruebas_planeadas = 99 where id = ${id}`,
        ],
        [
          "preregistrada_en",
          () => sql`update auditoria_corridas set preregistrada_en = now() where id = ${id}`,
        ],
      ];
      for (let i = 0; i < cambios.length; i++) {
        const [campo, fn] = cambios[i];
        assertEquals(await codigoDeError(fn), "55000", `el campo ${campo} deberia ser inmutable`);
      }
      // los campos de operacion si cambian
      assertEquals(
        await codigoDeError(() =>
          sql`update auditoria_corridas set costo_usd = 0.5, fase = 'ejecutar', cursor_fase = 'x' where id = ${id}`
        ),
        null,
      );
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "alfa y semilla tampoco cambian antes del preregistro",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      assertEquals(
        await codigoDeError(() => sql`update auditoria_corridas set alfa = 0.2 where id = ${e.corridaId}`),
        "55000",
      );
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "tras el preregistro no se insertan sondeos ni pruebas",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      await crearSondeo(sql, e);
      await sql`select auditoria_preregistrar(${e.corridaId})`;
      assertEquals(await codigoDeError(() => crearSondeo(sql, e)), "55000");
      assertEquals(await codigoDeError(() => crearResultado(sql, e)), "55000");
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "un sondeo no pasa a ok sin preregistro; con preregistro si",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    const otra = await crearCorrida(sql);
    try {
      const sinPre = await crearSondeo(sql, e, {}, otra);
      assertEquals(
        await codigoDeError(() => sql`update auditoria_sondeos set estado = 'ok' where id = ${sinPre.id}`),
        "55000",
      );
      // tampoco se puede insertar directamente en ok
      assertEquals(
        await codigoDeError(() =>
          sql`insert into auditoria_sondeos (corrida_id, modo, clave_idempotencia, modelo_id, tipo, idioma,
                                             hash_prompt, cota_usd, estado)
              values (${otra}, 'simulado', ${crypto.randomUUID()}, ${e.modeloId}, 'control_positivo', 'es',
                      ${"0".repeat(64)}, 0, 'ok')`
        ),
        "55000",
      );

      const conPre = await crearSondeo(sql, e);
      await sql`select auditoria_preregistrar(${e.corridaId})`;
      assertEquals(
        await codigoDeError(() => sql`update auditoria_sondeos set estado = 'ok' where id = ${conPre.id}`),
        null,
      );
    } finally {
      await borrarEscenario(sql, e, [otra]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "solo service_role ejecuta funciones auditoria_*; anon y authenticated reciben permission denied",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const funciones = await sql`
        select p.oid::regprocedure::text as firma,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
               has_function_privilege('service_role', p.oid, 'execute') as service_role,
               p.prosecdef as security_definer, p.prorettype = 'trigger'::regtype as es_trigger
          from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.proname like 'auditoria\\_%'
         order by 1`;
      assert(funciones.length >= 14, `se esperaban al menos 14 funciones, hay ${funciones.length}`);
      for (let i = 0; i < funciones.length; i++) {
        const f = funciones[i];
        assertEquals(f.anon, false, `anon ejecuta ${f.firma}`);
        assertEquals(f.authenticated, false, `authenticated ejecuta ${f.firma}`);
        assertEquals(f.service_role, true, `service_role no ejecuta ${f.firma}`);
      }

      // llamadas reales con cada rol
      const llamadas: Array<[string, string]> = [
        ["auditoria_preregistrar", `select public.auditoria_preregistrar('${e.corridaId}')`],
        ["auditoria_consentimiento", `select public.auditoria_consentimiento('${e.creadorId}', 'opt_in')`],
        ["auditoria_holm_ordenar", `select public.auditoria_holm_ordenar('${e.corridaId}')`],
        ["auditoria_publicar_corrida", `select public.auditoria_publicar_corrida('${e.corridaId}', 10)`],
      ];
      const roles = ["anon", "authenticated"];
      for (let r = 0; r < roles.length; r++) {
        for (let i = 0; i < llamadas.length; i++) {
          const [nombre, consulta] = llamadas[i];
          const codigo = await codigoDeError(() =>
            sql.begin(async (tx) => {
              await tx.unsafe(`set local role ${roles[r]}`);
              await tx.unsafe(consulta);
            })
          );
          assertEquals(codigo, "42501", `${roles[r]} pudo ejecutar ${nombre}`);
        }
      }
      // service_role si puede
      const codigo = await codigoDeError(() =>
        sql.begin(async (tx) => {
          await tx.unsafe("set local role service_role");
          await tx.unsafe(`select public.auditoria_consentimiento('${e.creadorId}', 'opt_in')`);
        })
      );
      assertEquals(codigo, null);
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "consentimiento: sin fila aplica el defecto; con fila manda la preferencia",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenario(sql);
    try {
      const [a] = await sql`select auditoria_consentimiento(${e.creadorId}, 'opt_in') as v`;
      const [b] = await sql`select auditoria_consentimiento(${e.creadorId}, 'opt_out') as v`;
      assertEquals([a.v, b.v], [false, true]);
      await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${e.creadorId}, true)`;
      const [c] = await sql`select auditoria_consentimiento(${e.creadorId}, 'opt_in') as v`;
      assertEquals(c.v, true);
      const [antes] =
        await sql`select actualizado_en from auditoria_preferencias where creador_id = ${e.creadorId}`;
      await new Promise((r) => setTimeout(r, 20));
      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${e.creadorId}`;
      const [despues] =
        await sql`select actualizado_en from auditoria_preferencias where creador_id = ${e.creadorId}`;
      assertNotEquals(despues.actualizado_en.getTime(), antes.actualizado_en.getTime());
      assertEquals(
        await codigoDeError(() => sql`select auditoria_consentimiento(${e.creadorId}, 'x')`),
        "22023",
      );
    } finally {
      await borrarEscenario(sql, e);
      await sql.end();
    }
  },
});
