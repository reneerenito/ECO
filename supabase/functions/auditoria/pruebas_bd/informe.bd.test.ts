// T11 y T15 · `GET /informe/v1/{creador}` (design §11; R8). Contrato: docs/auditoria/informe-contrato.md.
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { crearManejadorInforme } from "../../informe/manejador.ts";
import { configDePrueba } from "./ayudas/fases.ts";
import { borrarInformeSintetico, crearInformeSintetico, crearUsuarioAuth } from "./ayudas/informe.ts";
import { conectar, hexAleatorio, SIN_BD, type Sql } from "./ayudas/bd.ts";
import { cargarOpenapi, esquemaRespuestaInforme, validar } from "../pruebas/ayudas/esquema_openapi.ts";

// T30: cada respuesta de este archivo se valida contra docs/openapi.yaml (estricto: sin campos sin declarar)
const OPENAPI = await cargarOpenapi();
export const respuestasValidadas = { total: 0, porStatus: new Map<number, number>() };

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const LLAVE = "secreto-falso-largo";
const CONTRATO = new URL("../../../../docs/auditoria/informe-contrato.md", import.meta.url);

type Cuerpo = Record<string, unknown>;

function manejadorDe(
  sql: Sql,
  tokens: Map<string, string> = new Map(),
  cambios: Record<string, string> = {},
) {
  return crearManejadorInforme({
    resultadoConfig: { config: configDePrueba(cambios), faltantes: [], invalidas: [] },
    sql,
    verificarJwt: (token) => Promise.resolve(tokens.get(token) ?? null),
    ahora: () => new Date("2026-12-09T15:04:05Z"),
  });
}

async function pedir(
  h: (r: Request) => Promise<Response>,
  ruta: string,
  cabeceras: Record<string, string> = { "x-eco-ingesta-key": LLAVE },
  metodo = "GET",
): Promise<{ status: number; cuerpo: Cuerpo; cabeceras: Headers }> {
  const r = await h(
    new Request(`http://localhost/functions/v1${ruta}`, { method: metodo, headers: cabeceras }),
  );
  const cuerpo = await r.json();
  const fallos = validar(OPENAPI, esquemaRespuestaInforme(OPENAPI, r.status), cuerpo, { estricto: true });
  assertEquals(fallos, [], `la respuesta ${r.status} de ${metodo} ${ruta} no cumple docs/openapi.yaml`);
  respuestasValidadas.total++;
  respuestasValidadas.porStatus.set(r.status, (respuestasValidadas.porStatus.get(r.status) ?? 0) + 1);
  return { status: r.status, cuerpo, cabeceras: r.headers };
}

function codigo(r: { cuerpo: Cuerpo }): string {
  return (r.cuerpo.error as { codigo: string }).codigo;
}

Deno.test({
  name: "401, 400, 403, 404 y 405 en el orden del contrato",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nTitulares: 2 });
    const [titA, titB] = a.titulares;
    const tokens = new Map([["token-a", titA.userId], ["token-b", titB.userId]]);
    try {
      const h = manejadorDe(sql, tokens);
      const base = `/informe/v1/${titA.creadorId}?mes=${a.periodo}`;
      // 401
      assertEquals((await pedir(h, base, {})).status, 401);
      assertEquals((await pedir(h, base, { "x-eco-ingesta-key": "mala" })).status, 401);
      assertEquals((await pedir(h, base, { authorization: "Bearer desconocido" })).status, 401);
      // una llave mala no cae al JWT
      assertEquals(
        (await pedir(h, base, { "x-eco-ingesta-key": "mala", authorization: "Bearer token-a" })).status,
        401,
      );
      // 403: JWT de otro titular
      const otro = await pedir(h, base, { authorization: "Bearer token-b" });
      assertEquals([otro.status, codigo(otro)], [403, "prohibido"]);
      // 403: JWT propio pidiendo simulado
      const sim = await pedir(h, `${base}&modo=simulado`, { authorization: "Bearer token-a" });
      assertEquals([sim.status, codigo(sim)], [403, "modo_no_permitido"]);
      // 200 con JWT propio
      assertEquals((await pedir(h, base, { authorization: "Bearer token-a" })).status, 200);
      // 400: parametros (antes que la autenticacion)
      const malos = [
        `/informe/v1/no-es-uuid`,
        `${base.replace(a.periodo, "2026-13")}`,
        `${base}&modo=otro`,
        `${base}&idioma=ESP`,
        `${base}&limite=0`,
        `${base}&limite=201`,
        `${base}&limite=abc`,
        `${base}&cursor=basura`,
      ];
      for (const ruta of malos) {
        const r = await pedir(h, ruta, {});
        assertEquals([r.status, codigo(r)], [400, "parametro_invalido"], ruta);
      }
      // 400: un cursor de otro titular no sirve (aunque sea valido para el suyo)
      const p1 = await pedir(h, `/informe/v1/${titB.creadorId}?mes=${a.periodo}&limite=1`);
      const cursorB = (p1.cuerpo.pagina as { siguiente_cursor: string }).siguiente_cursor;
      assertNotEquals(cursorB, null);
      const robado = await pedir(h, `${base}&cursor=${cursorB}`);
      assertEquals([robado.status, codigo(robado)], [400, "parametro_invalido"]);
      // 404
      const sinTitular = await pedir(h, `/informe/v1/${crypto.randomUUID()}?mes=${a.periodo}`);
      assertEquals([sinTitular.status, codigo(sinTitular)], [404, "creador_no_encontrado"]);
      const sinCorrida = await pedir(h, `/informe/v1/${titA.creadorId}?mes=1000-01`);
      assertEquals([sinCorrida.status, codigo(sinCorrida)], [404, "informe_no_disponible"]);
      const sinReal = await pedir(h, `/informe/v1/${titA.creadorId}?mes=${a.periodo}&modo=simulado`);
      assertEquals([sinReal.status, codigo(sinReal)], [404, "informe_no_disponible"]);
      // 405
      assertEquals((await pedir(h, base, { "x-eco-ingesta-key": LLAVE }, "POST")).status, 405);
      // simulado cerrado en produccion para la llave
      const prod = manejadorDe(sql, tokens, { ECO_ENTORNO: "produccion" });
      const cerrado = await pedir(prod, `${base}&modo=simulado`);
      assertEquals([cerrado.status, codigo(cerrado)], [400, "modo_no_permitido"]);
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql.end();
    }
  },
});

function formaDe(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.length > 0 ? [formaDe(valor[0])] : [];
  if (valor !== null && typeof valor === "object") {
    const salida: Record<string, unknown> = {};
    for (const k of Object.keys(valor as Cuerpo).sort()) salida[k] = formaDe((valor as Cuerpo)[k]);
    return salida;
  }
  return valor === null ? "null" : typeof valor;
}

Deno.test({
  name: "la respuesta real tiene la misma forma que el ejemplo del contrato",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nObras: 2 });
    try {
      const md = await Deno.readTextFile(CONTRATO);
      const bloque = md.slice(md.indexOf("## 4. Respuesta 200"));
      const inicio = bloque.indexOf("```json") + "```json".length;
      const ejemplo = JSON.parse(bloque.slice(inicio, bloque.indexOf("```", inicio)));
      const r = await pedir(manejadorDe(sql), `/informe/v1/${a.titulares[0].creadorId}?mes=${a.periodo}`);
      assertEquals(r.status, 200);
      // el ejemplo tiene `siguiente_cursor` con valor y la respuesta de una sola pagina lo tiene null
      const forma = formaDe(r.cuerpo) as Cuerpo;
      const formaEjemplo = formaDe(ejemplo) as Cuerpo;
      (forma.pagina as Cuerpo).siguiente_cursor = "string";
      (forma as Cuerpo).rotulo = "string";
      (formaEjemplo as Cuerpo).rotulo = "string";
      assertEquals(forma, formaEjemplo);
      assertEquals(r.cuerpo.version_contrato, ejemplo.version_contrato);
      assertEquals(r.cuerpo.limites, ejemplo.limites);
      assertEquals(r.cuerpo.correccion, "holm");
      assertEquals(r.cuerpo.rotulo, null);
      assertEquals(r.cuerpo.generado_en, "2026-12-09T15:04:05.000Z");
      // la respuesta no contiene secretos, prompts ni respuestas
      const texto = JSON.stringify(r.cuerpo);
      for (const prohibido of ["secreto", "texto_canario", "prompt", "respuesta"]) {
        assert(!texto.includes(`"${prohibido}`), prohibido);
      }
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql.end();
    }
  },
});

Deno.test({
  name: "el informe de un titular trae totales, hallazgo, controles y resultados solo suyos",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nTitulares: 2, nObras: 2 });
    try {
      const h = manejadorDe(sql);
      const r = await pedir(h, `/informe/v1/${a.titulares[0].creadorId}?mes=${a.periodo}`);
      assertEquals(r.status, 200);
      const c = r.cuerpo;
      assertEquals([c.periodo, c.modo, c.estado_corrida, c.auditoria_activa, c.idioma], [
        a.periodo,
        "real",
        "completada",
        true,
        "es",
      ]);
      assertEquals([c.obras_auditadas, c.detecciones, c.umbral, c.alfa], [2, 1, 0.01, 0.01]);
      assertEquals(c.modelos_sondeados, a.modelos.map((m) => m.nombre).sort());
      assertEquals(c.controles, {
        negativos_total: 2,
        negativos_con_deteccion: 0,
        positivos_total: 2,
        positivos_detectados: 2,
        modelos_invalidos: [],
      });
      assertEquals(c.cobertura, { obras_elegibles: 2, obras_auditadas: 2 });
      const resultados = c.resultados as Cuerpo[];
      assertEquals(resultados.length, 4);
      const propias = new Set(a.titulares[0].obras);
      for (const f of resultados) assert(propias.has(f.obra_id as string), "resultado de otro titular");
      const ev = resultados.find((f) => f.nivel === "evidencia") as Cuerpo;
      assertEquals(resultados.filter((f) => f.nivel === "evidencia").length, 1);
      assertEquals(ev.canario_detectado, true);
      assertEquals(ev.p_valor, ev.p_crudo);
      assert((ev.p_ajustado as number) < 1e-30);
      const sin = resultados.find((f) => f.nivel === "sin_hallazgos") as Cuerpo;
      assertEquals([sin.canario_detectado, sin.p_ajustado], [false, 1]);
      assert((c.resumen as string).includes("1 de tus resultados"));
      assertEquals((c.limites as string[]).length, 7);

      // el otro titular no tiene hallazgos y recibe el resumen de "sin hallazgos"
      const b = await pedir(h, `/informe/v1/${a.titulares[1].creadorId}?mes=${a.periodo}`);
      assertEquals(b.cuerpo.detecciones, 0);
      assert((b.cuerpo.resumen as string).includes("No se encontró evidencia"));
      assert((b.cuerpo.resumen as string).includes("Esto no prueba que no hayan usado tu obra"));

      // una prueba sin publicar (visible_titular = false) no se cuenta en modo real
      await sql`update auditoria_resultados set visible_titular = false where creador_id = ${
        a.titulares[1].creadorId
      }`;
      const oculto = await pedir(h, `/informe/v1/${a.titulares[1].creadorId}?mes=${a.periodo}`);
      assertEquals([oculto.cuerpo.obras_auditadas, (oculto.cuerpo.resultados as unknown[]).length], [0, 0]);
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql.end();
    }
  },
});

Deno.test({
  name: "casos 200 especiales: auditoria inactiva, titular sin obras y modelo invalido",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nObras: 1 });
    const userVacio = await crearUsuarioAuth(sql);
    const [vacio] = await sql`
      insert into creadores (nombre, user_id) values ('sin obras', ${userVacio})
      on conflict (user_id) do update set nombre = excluded.nombre returning id`;
    await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${vacio.id}, true)`;
    const [inactivo] = await sql`insert into creadores (nombre) values ('inactivo') returning id`;
    await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${inactivo.id}, false)`;
    const [nuevo] = await sql`insert into creadores (nombre) values ('sin preferencia') returning id`;
    try {
      const h = manejadorDe(sql);
      // sin obras en la corrida
      const r = await pedir(h, `/informe/v1/${vacio.id}?mes=${a.periodo}`);
      assertEquals(r.status, 200);
      assertEquals([r.cuerpo.obras_auditadas, r.cuerpo.detecciones, r.cuerpo.resultados], [0, 0, []]);
      assertEquals(r.cuerpo.cobertura, { obras_elegibles: 0, obras_auditadas: 0 });
      assertEquals(r.cuerpo.estado_corrida, "completada");
      assert((r.cuerpo.resumen as string).includes("no había obras tuyas"));
      assert((r.cuerpo.resumen as string).includes("Esto no dice nada sobre si alguien usó tu obra"));
      assertEquals((r.cuerpo.pagina as Cuerpo).siguiente_cursor, null);

      // auditoria inactiva (preferencia en false) y titular nuevo sin preferencia (opt_in): ambos inactivos
      for (const id of [inactivo.id, nuevo.id]) {
        const i = await pedir(h, `/informe/v1/${id}?mes=${a.periodo}`);
        assertEquals(i.status, 200);
        assertEquals([i.cuerpo.auditoria_activa, i.cuerpo.resultados, i.cuerpo.obras_auditadas], [
          false,
          [],
          0,
        ]);
        assertEquals([i.cuerpo.estado_corrida, i.cuerpo.periodo], [null, a.periodo]);
        assert((i.cuerpo.resumen as string).includes("desactivada"));
      }
      // inactivo, sin mes: periodo null, y no depende de que exista una corrida
      const sinMes = await pedir(h, `/informe/v1/${inactivo.id}?modo=real`);
      assertEquals([sinMes.status, sinMes.cuerpo.periodo], [200, null]);

      // un modelo invalido (control positivo fallido) se informa en `controles`
      await sql`
        update auditoria_sondeos set detecto_objetivo = false
         where corrida_id = ${a.corridaId} and tipo = 'control_positivo' and modelo_id = ${a.modelos[1].id}`;
      const inv = await pedir(h, `/informe/v1/${a.titulares[0].creadorId}?mes=${a.periodo}`);
      assertEquals((inv.cuerpo.controles as Cuerpo).modelos_invalidos, [a.modelos[1].nombre]);
      assertEquals((inv.cuerpo.controles as Cuerpo).positivos_detectados, 1);
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql`delete from creadores where id = any(${[vacio.id, inactivo.id, nuevo.id]}::uuid[])`;
      await sql`delete from auth.users where id = ${userVacio}`;
      await sql.end();
    }
  },
});

Deno.test({
  name: "paginacion por cursor: 3 paginas sin repetir ni omitir filas y con los mismos totales",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nObras: 6, nModelos: 2 }); // 12 resultados
    try {
      const h = manejadorDe(sql);
      const id = a.titulares[0].creadorId;
      const vistos: string[] = [];
      let cursor: string | null = null;
      const tamanos: number[] = [];
      let totales: unknown = null;
      for (let i = 0; i < 10; i++) {
        const q = new URLSearchParams({ mes: a.periodo, limite: "5" });
        if (cursor !== null) q.set("cursor", cursor);
        const r = await pedir(h, `/informe/v1/${id}?${q}`);
        assertEquals(r.status, 200);
        const resultados = r.cuerpo.resultados as Cuerpo[];
        tamanos.push(resultados.length);
        for (const f of resultados) vistos.push(`${f.obra_id}|${f.modelo}`);
        const t = {
          o: r.cuerpo.obras_auditadas,
          d: r.cuerpo.detecciones,
          c: r.cuerpo.controles,
          cob: r.cuerpo.cobertura,
          total: (r.cuerpo.pagina as Cuerpo).total_resultados,
        };
        if (totales === null) totales = t;
        assertEquals(t, totales);
        cursor = (r.cuerpo.pagina as Cuerpo).siguiente_cursor as string | null;
        if (cursor === null) break;
      }
      assertEquals(tamanos, [5, 5, 2]);
      assertEquals(new Set(vistos).size, 12);
      assertEquals((totales as { total: number }).total, 12);
      // el orden es obra_id y despues modelo_id
      const esperado = await sql`
        select obra_id, m.proveedor || '/' || m.id_modelo as modelo
          from auditoria_resultados r join auditoria_modelos m on m.id = r.modelo_id
         where r.corrida_id = ${a.corridaId} order by r.obra_id, r.modelo_id`;
      const orden: string[] = [];
      for (const f of esperado) orden.push(`${f.obra_id}|${f.modelo}`);
      assertEquals(vistos, orden);
      // con limite igual al total, una sola pagina y cursor null
      const unica = await pedir(h, `/informe/v1/${id}?mes=${a.periodo}&limite=12`);
      assertEquals((unica.cuerpo.pagina as Cuerpo).siguiente_cursor, null);
      assertEquals((unica.cuerpo.resultados as unknown[]).length, 12);
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql.end();
    }
  },
});

Deno.test({
  name: "idioma, rotulo de simulacion, mes mas reciente y alias con Deprecation",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { periodo: "9999-11" });
    const b = await crearInformeSintetico(sql, { periodo: "9999-12", nObras: 1 });
    const s = await crearInformeSintetico(sql, { modo: "simulado" });
    try {
      const h = manejadorDe(sql);
      const id = a.titulares[0].creadorId;
      // idioma pedido, idioma sin plantillas (cae al por defecto) y preferencia del titular
      const en = await pedir(h, `/informe/v1/${id}?mes=9999-11&idioma=en`);
      assertEquals(en.cuerpo.idioma, "en");
      assert((en.cuerpo.limites as string[])[0].startsWith("It only detects literal reproduction"));
      const fr = await pedir(h, `/informe/v1/${id}?mes=9999-11&idioma=fr`);
      assertEquals(fr.cuerpo.idioma, "es");
      await sql`update auditoria_preferencias set idioma_informe = 'en' where creador_id = ${id}`;
      const pref = await pedir(h, `/informe/v1/${id}?mes=9999-11`);
      assertEquals(pref.cuerpo.idioma, "en");
      const explicito = await pedir(h, `/informe/v1/${id}?mes=9999-11&idioma=es`);
      assertEquals(explicito.cuerpo.idioma, "es");

      // sin `mes`: la corrida terminada mas reciente del modo (9999-12 no incluye a este titular: 0 obras)
      const reciente = await pedir(h, `/informe/v1/${id}`);
      assertEquals(reciente.cuerpo.periodo, "9999-12");
      assertEquals(reciente.cuerpo.obras_auditadas, 0);
      const propio = await pedir(h, `/informe/v1/${b.titulares[0].creadorId}`);
      assertEquals(propio.cuerpo.obras_auditadas, 1);

      // simulacion: rotulo visible, y nunca se mezcla con las corridas reales
      const sim = await pedir(h, `/informe/v1/${s.titulares[0].creadorId}?mes=${s.periodo}&modo=simulado`);
      assertEquals([sim.status, sim.cuerpo.modo, sim.cuerpo.rotulo], [200, "simulado", "SIMULACION"]);
      assert((sim.cuerpo.resumen as string).startsWith("SIMULACION"));
      const mezcla = await pedir(h, `/informe/v1/${s.titulares[0].creadorId}?mes=${s.periodo}`);
      assertEquals(mezcla.status, 404);

      // alias: mismo cuerpo con Deprecation y Link; la ruta versionada no los lleva
      const v1 = await pedir(h, `/informe/v1/${id}?mes=9999-11&idioma=es`);
      const alias = await pedir(h, `/informe/${id}?mes=9999-11&idioma=es`);
      assertEquals(alias.status, 200);
      assertEquals(alias.cabeceras.get("Deprecation"), "true");
      assertEquals(
        alias.cabeceras.get("Link"),
        `</functions/v1/informe/v1/${id}>; rel="successor-version"`,
      );
      assertEquals(v1.cabeceras.get("Deprecation"), null);
      assertEquals(alias.cuerpo, v1.cuerpo);
    } finally {
      await borrarInformeSintetico(sql, a);
      await borrarInformeSintetico(sql, b);
      await borrarInformeSintetico(sql, s);
      await sql.end();
    }
  },
});

Deno.test({
  name: "los campos de la propuesta minima de openapi se conservan",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const a = await crearInformeSintetico(sql, { nObras: 1, nModelos: 1, evidencia: false });
    try {
      const r = await pedir(manejadorDe(sql), `/informe/v1/${a.titulares[0].creadorId}?mes=${a.periodo}`);
      for (
        const campo of [
          "creador_id",
          "periodo",
          "modelos_sondeados",
          "obras_auditadas",
          "detecciones",
          "umbral",
        ]
      ) {
        assert(campo in r.cuerpo, campo);
      }
      const f = (r.cuerpo.resultados as Cuerpo[])[0];
      for (const campo of ["obra_id", "modelo", "canario_detectado", "p_valor"]) assert(campo in f, campo);
      assertEquals(r.cuerpo.detecciones, 0);
      assertEquals(f.p_ajustado, 1);
      assertEquals(hexAleatorio(1).length, 2);
    } finally {
      await borrarInformeSintetico(sql, a);
      await sql.end();
    }
  },
});

Deno.test({
  name: "contrato (T30): todas las respuestas de este archivo cumplieron docs/openapi.yaml",
  ...opciones,
  fn: () => {
    assert(respuestasValidadas.total >= 30, `solo se validaron ${respuestasValidadas.total} respuestas`);
    for (const status of [200, 400, 401, 403, 404, 405]) {
      assert((respuestasValidadas.porStatus.get(status) ?? 0) > 0, `ninguna respuesta ${status} validada`);
    }
  },
});
