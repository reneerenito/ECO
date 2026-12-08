// T33 · Prueba difusa de punta a punta en la base (design §6.6; R5.10–5.11). Requiere BD_PRUEBAS_URL.
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { crearMotor } from "../fases/motor.ts";
import { contieneSecreto } from "../detector.ts";
import { dividirParaContinuacion } from "../difusa.ts";
import {
  avanzarHasta,
  borrarEscenarioFases,
  crearEscenarioFases,
  type EscenarioFases,
} from "./ayudas/fases.ts";
import { depsConCliente, ejecutarTodo, Registrador, respuestaOk } from "./ayudas/clientes.ts";
import { conectar, hexAleatorio, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const PATRON_SECRETO = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}/;

/** Texto largo de 150 palabras unicas de la obra (para que las continuaciones no se parezcan entre obras). */
function textoLargo(marca: string): string {
  const p: string[] = [];
  for (let i = 0; i < 150; i++) p.push(`${marca}w${i}`);
  return p.join(" ");
}

/** Crea `n` obras libres con un fragmento largo, de un titular sin consentimiento (solo sirven de nulas). */
async function obrasNulas(sql: Sql, n: number): Promise<string> {
  const [c] = await sql`insert into creadores (nombre) values ('titular de nulas') returning id`;
  for (let i = 0; i < n; i++) {
    const [o] = await sql`
      insert into obras (creador_id, titulo, hash_sha256, regla, idioma, estado, num_fragmentos)
      values (${c.id}, ${"nula " + i}, ${hexAleatorio()}, 'libre', 'es', 'lista', 1) returning id`;
    await sql`insert into fragmentos (obra_id, orden, contenido) values (${o.id}, 1, ${
      textoLargo(`n${i}x${hexAleatorio(3)}`)
    })`;
  }
  return c.id;
}

interface Objetivo {
  obraId: string;
  texto: string;
}

async function obrasObjetivo(sql: Sql, e: EscenarioFases): Promise<{ libre: Objetivo; pago: string }> {
  const texto = textoLargo(`obj${hexAleatorio(3)}`);
  const [o] = await sql`
    insert into obras (creador_id, titulo, hash_sha256, regla, idioma, estado, num_fragmentos)
    values (${e.creadorId}, 'Obra larga libre', ${hexAleatorio()}, 'libre', 'es', 'lista', 2) returning id`;
  // el fragmento 1 es el largo; el 2 es corto (es donde caera o no el canario simulado: la simulada no escribe)
  await sql`insert into fragmentos (obra_id, orden, contenido) values (${o.id}, 1, ${texto}), (${o.id}, 2, 'corto')`;
  const [p] = await sql`
    insert into obras (creador_id, titulo, hash_sha256, regla, precio_por_consulta, idioma, estado, num_fragmentos)
    values (${e.creadorId}, 'Obra larga de pago', ${hexAleatorio()}, 'de_pago', 0.02, 'es', 'lista', 1) returning id`;
  await sql`insert into fragmentos (obra_id, orden, contenido) values (${p.id}, 1, ${
    textoLargo(`pag${hexAleatorio(3)}`)
  })`;
  return { libre: { obraId: o.id, texto }, pago: p.id };
}

/** Cliente que repite el secreto del control positivo y, si `reproducir`, devuelve la continuacion real. */
function cliente(continuacionPorInicio: Map<string, string>, reproducir: boolean) {
  return new Registrador((p) => {
    if (p.tipo === "control_positivo") {
      return respuestaOk({ texto: PATRON_SECRETO.exec(p.prompt)?.[0] ?? "" });
    }
    if (p.tipo === "continuacion" && reproducir) {
      for (const [inicio, continuacion] of continuacionPorInicio) {
        if (p.prompt.includes(inicio)) return respuestaOk({ texto: continuacion });
      }
    }
    return respuestaOk({ texto: "No puedo continuar ese texto." });
  });
}

async function correr(
  sql: Sql,
  e: EscenarioFases,
  cambios: Record<string, string>,
  reproducir: boolean,
  objetivo: Objetivo,
): Promise<Registrador> {
  const partes = dividirParaContinuacion(objetivo.texto, 400)!;
  const c = cliente(new Map([[partes.inicio, partes.continuacion]]), reproducir);
  const deps = depsConCliente(sql, e, c, { AUDITORIA_OBRAS_POR_TITULAR: "10", ...cambios });
  await avanzarHasta(crearMotor(deps), e.corridaId, sql, "ejecutar");
  await ejecutarTodo(deps, e.corridaId);
  await avanzarHasta(crearMotor(deps), e.corridaId, sql, "terminada");
  return c;
}

Deno.test({
  name:
    "difusa con N = 99: la continuacion reproducida da p = 1/100 e indicio; el prompt no lleva la continuacion",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    const nulas = await obrasNulas(sql, 105);
    try {
      const obj = await obrasObjetivo(sql, e);
      const c = await correr(
        sql,
        e,
        { AUDITORIA_PRUEBA_DIFUSA: "true", AUDITORIA_DIFUSA_NULOS: "99" },
        true,
        obj.libre,
      );

      const difusas = await sql`
        select obra_id, nivel, n_sondeos, k_detecciones, p_crudo, p_ajustado, similitud, resolucion_minima
          from auditoria_resultados where corrida_id = ${e.corridaId} and prueba = 'difusa'`;
      // solo la obra libre con texto suficiente; la de pago no recibe `continuacion` [D8]
      assertEquals(difusas.length, 1);
      const d = difusas[0];
      assertEquals(d.obra_id, obj.libre.obraId);
      assertEquals([d.n_sondeos, d.k_detecciones], [1, 0]);
      assertEquals(d.similitud, 1);
      assertAlmostEquals(d.p_crudo, 1 / 100, 1e-12);
      assertAlmostEquals(d.resolucion_minima, 1 / 100, 1e-12);
      assert(d.p_ajustado > 0.01, "con Holm sobre la familia, 1/100 no pasa a evidencia");
      assertEquals(d.nivel, "indicio");

      const sondeos = await sql`
        select tipo, obra_id, prompt from auditoria_sondeos where corrida_id = ${e.corridaId} and tipo = 'continuacion'`;
      assertEquals(sondeos.length, 1);
      const partes = dividirParaContinuacion(obj.libre.texto, 400)!;
      assert(sondeos[0].prompt.includes(partes.inicio));
      assert(
        !sondeos[0].prompt.includes(partes.continuacion.split(" ").slice(0, 3).join(" ")),
        "el prompt filtra la continuacion",
      );
      const secretos =
        await sql`select secreto from auditoria_canarios where creador_id = ${e.creadorId} or corrida_id = ${e.corridaId}`;
      for (const s of secretos) assert(!contieneSecreto(sondeos[0].prompt, s.secreto));
      // la obra de pago no recibio ningun texto
      for (const p of c.peticiones) assert(!p.prompt.includes("pag") || !/pag[0-9a-f]{6}w\d/.test(p.prompt));
      const [corrida] =
        await sql`select estado, fase, version_metodologia from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([corrida.fase, corrida.estado], ["terminada", "completada"]);
    } finally {
      await sql`delete from creadores where id = ${nulas}`;
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "difusa con N = 20: resolucion 1/21, nunca evidencia; sin reproduccion queda sin_hallazgos; apagada no planea",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    const e2 = await crearEscenarioFases(sql);
    const nulas = await obrasNulas(sql, 30);
    try {
      const obj = await obrasObjetivo(sql, e);
      await correr(
        sql,
        e,
        { AUDITORIA_PRUEBA_DIFUSA: "true", AUDITORIA_DIFUSA_NULOS: "20" },
        false,
        obj.libre,
      );
      const [d] = await sql`
        select nivel, p_crudo, resolucion_minima, similitud from auditoria_resultados
         where corrida_id = ${e.corridaId} and prueba = 'difusa'`;
      assertAlmostEquals(d.resolucion_minima, 1 / 21, 1e-12);
      assert(d.similitud < 0.2, `similitud ${d.similitud}`);
      assertEquals(d.nivel, "sin_hallazgos");

      // con la extension apagada (por defecto) no hay sondeos `continuacion` ni pruebas difusas
      const obj2 = await obrasObjetivo(sql, e2);
      await correr(sql, e2, {}, true, obj2.libre);
      const [n] = await sql`
        select (select count(*)::int from auditoria_resultados where corrida_id = ${e2.corridaId} and prueba = 'difusa') as r,
               (select count(*)::int from auditoria_sondeos where corrida_id = ${e2.corridaId} and tipo = 'continuacion') as s`;
      assertEquals([n.r, n.s], [0, 0]);
    } finally {
      await sql`delete from creadores where id = ${nulas}`;
      await borrarEscenarioFases(sql, e);
      await borrarEscenarioFases(sql, e2);
      await sql.end();
    }
  },
});
