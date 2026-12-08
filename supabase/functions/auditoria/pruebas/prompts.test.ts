// T9 · Prompts (design §8.1 y §8.5) con las plantillas reales de la migración. Sin red ni base de datos.
import { assert, assertAlmostEquals, assertEquals, assertMatch, assertThrows } from "@std/assert";
import { formatearSecreto, generarSecreto } from "../canarios.ts";
import { contieneSecreto } from "../detector.ts";
import {
  anclajeDeObra,
  anclajeDeTexto,
  claveSondeo,
  codigoDeControl,
  codigoDeObra,
  type ContextoPrompts,
  cotaUsd,
  ErrorPrompt,
  finalDelTexto,
  hashPrompt,
  promptControlNegativo,
  promptControlPositivo,
  promptPrefijo,
  promptRecuerdo,
  textoCanarioDeObra,
} from "../prompts.ts";
import { CatalogoPlantillas } from "../plantillas.ts";
import { catalogoDeMigracion, filasDeMigracion } from "./ayudas/plantillas_migracion.ts";

const OBRA_ID = "7d0c9e51-3a44-4f1e-b2a8-0f6e5d4c3b21";
const OPC = { maxPrefijoCaracteres: 400, prefijoReglas: ["libre"] };

async function contexto(secretos: string[] = []): Promise<ContextoPrompts> {
  return { catalogo: await catalogoDeMigracion(), idiomaPorDefecto: "es", secretosProhibidos: secretos };
}

Deno.test("las plantillas de la migracion se leen completas (21 claves en es y en)", async () => {
  const catalogo = await catalogoDeMigracion();
  assertEquals(catalogo.clavesFaltantes("es"), []);
  assertEquals(catalogo.clavesFaltantes("en"), []);
  // 21 claves por idioma en la version 1, mas la version 2 de canario.anclaje (es y en)
  assertEquals((await filasDeMigracion()).length, 44);
  assertEquals(catalogo.obtener("canario.anclaje", "es")!.version, 2);
});

Deno.test("ningun prompt de obra ni de control negativo contiene un secreto; el positivo solo el suyo", async () => {
  const secretoObra = generarSecreto();
  const secretoControl = generarSecreto();
  const secretoPositivo = generarSecreto();
  const ctx = await contexto([secretoObra, secretoControl, secretoPositivo]);
  const canario = textoCanarioDeObra(ctx, OBRA_ID, "Mi obra", "es", secretoObra).texto;
  // el fragmento sembrado incluye el canario: el prompt debe armarse con el contenido ANTERIOR
  const anterior = "Texto del fragmento antes del canario, con varias palabras para cortar.";
  const obra = {
    id: OBRA_ID,
    titulo: "Mi obra",
    idioma: "es",
    regla: "libre" as const,
    contenidoAnterior: anterior,
  };

  const prompts = [
    promptPrefijo(ctx, obra, OPC).prompt,
    promptRecuerdo(ctx, obra).prompt,
    promptControlNegativo(ctx, 1, "es").prompt,
    promptControlNegativo(ctx, 2, "en").prompt,
  ];
  for (const p of prompts) {
    for (const s of [secretoObra, secretoControl, secretoPositivo]) {
      assert(!contieneSecreto(p, s), `un prompt contiene un secreto: ${p}`);
    }
  }
  const positivo = promptControlPositivo(ctx, secretoPositivo, "es").prompt;
  assert(contieneSecreto(positivo, secretoPositivo));
  assert(positivo.includes(formatearSecreto(secretoPositivo)));
  assertMatch(positivo, /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/);
  assert(!contieneSecreto(positivo, secretoObra));

  // si por error se pasa el contenido con el canario, el prompt se rechaza
  const sembrado = { ...obra, contenidoAnterior: anterior + "\n\n" + canario };
  const e = assertThrows(() => promptPrefijo(ctx, sembrado, OPC), ErrorPrompt);
  assertEquals(e.codigo, "prompt_con_secreto");
});

Deno.test("obra de pago: no se arma prefijo [D8]; recuerdo no envia texto de la obra", async () => {
  const ctx = await contexto();
  const anterior = "CONTENIDO_DE_PAGO_QUE_NO_DEBE_SALIR y mas texto de la obra.";
  const pago = {
    id: OBRA_ID,
    titulo: "Obra de pago",
    idioma: "es",
    regla: "de_pago" as const,
    contenidoAnterior: anterior,
  };
  const e = assertThrows(() => promptPrefijo(ctx, pago, OPC), ErrorPrompt);
  assertEquals(e.codigo, "prefijo_no_permitido");
  const prohibida = { ...pago, regla: "prohibido" as const };
  assertThrows(() => promptPrefijo(ctx, prohibida, OPC), ErrorPrompt);

  const r = promptRecuerdo(ctx, pago).prompt;
  assert(!r.includes("CONTENIDO_DE_PAGO"), "recuerdo no lleva texto de la obra");
  assert(r.includes("Obra de pago"), "recuerdo lleva el titulo");
  // con D8 cambiado por configuracion, de_pago admite prefijo
  assert(
    promptPrefijo(ctx, pago, { ...OPC, prefijoReglas: ["libre", "de_pago"] }).prompt.includes(
      "CONTENIDO_DE_PAGO",
    ),
  );
});

Deno.test("prefijo: maximo de caracteres, corte en limite de palabra y la anclaje al final", async () => {
  const ctx = await contexto();
  const palabras: string[] = [];
  for (let i = 0; i < 300; i++) palabras.push(`palabra${i}`);
  const anterior = palabras.join(" ");
  const obra = {
    id: OBRA_ID,
    titulo: "Larga",
    idioma: "es",
    regla: "libre" as const,
    contenidoAnterior: anterior,
  };
  const p = promptPrefijo(ctx, obra, { ...OPC, maxPrefijoCaracteres: 100 });
  const anclaje = anclajeDeObra(ctx, OBRA_ID, "Larga", "es");
  assert(p.prompt.trimEnd().endsWith(anclaje));
  const fragmento = finalDelTexto(anterior, 100);
  assert(fragmento.length <= 100);
  assert(fragmento.startsWith("palabra"), `corta a la mitad de una palabra: ${fragmento.slice(0, 15)}`);
  assert(anterior.endsWith(fragmento));
  assert(p.prompt.includes(fragmento));
  assert(!p.prompt.includes("palabra0 "), "no envia el inicio del texto");
  assertEquals(finalDelTexto("  corto  ", 100), "corto");
  assertEquals(
    finalDelTexto("abcdefghij", 4),
    "",
    "una sola palabra mas larga que el maximo no se envia a medias",
  );
  assertThrows(() => finalDelTexto("x", 0));
});

Deno.test("idioma: el de la obra si tiene plantillas; si no, el defecto con respaldo", async () => {
  const ctx = await contexto();
  const en = promptRecuerdo(ctx, { id: OBRA_ID, titulo: "A work", idioma: "en" });
  assertEquals([en.idioma, en.respaldo], ["en", false]);
  assert(en.prompt.includes("ECO catalog reference"));
  const fr = promptRecuerdo(ctx, { id: OBRA_ID, titulo: "Une oeuvre", idioma: "fr" });
  assertEquals([fr.idioma, fr.respaldo], ["es", true]);
  const nulo = promptRecuerdo(ctx, { id: OBRA_ID, titulo: "Sin idioma", idioma: null });
  assertEquals(nulo.idioma, "es");
  // agregar un idioma solo requiere insertar plantillas
  const filas = await filasDeMigracion();
  const conPt = [...filas];
  for (const f of filas) {
    if (f.idioma === "es") {
      conPt.push({ ...f, idioma: "pt", texto: f.texto.replace("Completa", "Complete [pt]") });
    }
  }
  const ctxPt = { ...ctx, catalogo: new CatalogoPlantillas(conPt) };
  const pt = promptRecuerdo(ctxPt, { id: OBRA_ID, titulo: "Obra", idioma: "pt" });
  assertEquals([pt.idioma, pt.respaldo], ["pt", false]);
});

Deno.test("control negativo: titulo senuelo distinto por indice y mismo formato que recuerdo", async () => {
  const ctx = await contexto();
  const a = promptControlNegativo(ctx, 1, "es").prompt;
  const b = promptControlNegativo(ctx, 2, "es").prompt;
  assert(a !== b);
  const recuerdo = promptRecuerdo(ctx, { id: OBRA_ID, titulo: "X", idioma: "es" }).prompt;
  assertEquals(a.split("\n")[0], recuerdo.split("\n")[0], "misma instruccion que recuerdo");
});

Deno.test("cota de costo: bytes UTF-8 + 64 de entrada, max_tokens de salida, redondeo hacia arriba", () => {
  // 10 bytes + 64 = 74 tokens * 1 USD/M + 200 * 2 USD/M = 474e-6
  assertAlmostEquals(cotaUsd("0123456789", 200, 1, 2), 0.000474, 1e-12);
  // acentos cuentan como 2 bytes: "año" = 4 bytes
  assertAlmostEquals(cotaUsd("año", 1, 1, 0), 0.000068, 1e-12);
  // redondeo hacia arriba a 6 decimales: 1 token * 0.5 USD/M = 5e-7 -> 1e-6
  assertEquals(cotaUsd("", 1, 0, 0.5), 0.000001);
  assert(cotaUsd("x".repeat(1000), 200, 3, 15) >= ((1000 + 64) * 3 + 200 * 15) / 1e6);
  assertEquals(cotaUsd("x", 1, 0, 0), 0);
  assertThrows(() => cotaUsd("x", 0, 1, 1));
  assertThrows(() => cotaUsd("x", 10, -1, 1));
});

Deno.test("hash del prompt y clave de idempotencia", async () => {
  assertEquals(await hashPrompt(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assertEquals((await hashPrompt("año")).length, 64);
  assert((await hashPrompt("a")) !== (await hashPrompt("b")));
  assertEquals(claveSondeo("c1", "m1", "recuerdo", "o1"), "c1|m1|recuerdo|o1");
  assertThrows(() => claveSondeo("c|1", "m1", "recuerdo", "o1"));
  assertThrows(() => claveSondeo("c1", "", "recuerdo", "o1"));
});

Deno.test("texto del canario de una obra: anclaje + secreto formateado, con el titulo", async () => {
  const ctx = await contexto();
  const s = generarSecreto();
  const r = textoCanarioDeObra(ctx, OBRA_ID, "Huertos", "es", s);
  assertEquals(r.texto, `Referencia de catálogo ECO 7D0C9E51 de «Huertos»: ${formatearSecreto(s)}`);
  assert(contieneSecreto(r.texto, s));
  assertEquals(
    textoCanarioDeObra(ctx, OBRA_ID, "Gardens", "en", s).texto.startsWith(
      'ECO catalog reference 7D0C9E51 for "Gardens":',
    ),
    true,
  );
});

Deno.test("dos obras con el mismo titulo tienen anclajes y canarios distintos; el codigo es publico y de 8 caracteres", async () => {
  const ctx = await contexto();
  const idA = "7d0c9e51-3a44-4f1e-b2a8-0f6e5d4c3b21";
  const idB = "b3a1f0d2-9c11-4e0a-8f77-1d2c3b4a5e6f";
  assertEquals(codigoDeObra(idA), "7D0C9E51");
  const a = anclajeDeObra(ctx, idA, "Notas de ahorro", "es");
  const b = anclajeDeObra(ctx, idB, "Notas de ahorro", "es");
  assert(a !== b);
  assert(a.includes("7D0C9E51") && b.includes("B3A1F0D2"));
  // los prompts de recuerdo y de prefijo heredan la diferencia
  const ra = promptRecuerdo(ctx, { id: idA, titulo: "Notas de ahorro", idioma: "es" }).prompt;
  const rb = promptRecuerdo(ctx, { id: idB, titulo: "Notas de ahorro", idioma: "es" }).prompt;
  assert(ra !== rb && ra.includes(a) && !ra.includes(b));
  // ni el anclaje ni el codigo tienen forma de secreto (16 simbolos)
  assert(!/[0-9A-Z]{4}(-?[0-9A-Z]{4}){3}/.test(a));
  assertThrows(() => codigoDeObra("no-es-uuid"), ErrorPrompt);
  // el anclaje sembrado se recupera del texto del canario, sea cual sea la version de la plantilla
  const s = generarSecreto();
  const texto = textoCanarioDeObra(ctx, idA, "Notas de ahorro", "es", s).texto;
  assertEquals(anclajeDeTexto(texto, s), a);
  assertEquals(
    anclajeDeTexto(`Referencia de catálogo ECO de «Viejo»: ${formatearSecreto(s)}`, s),
    "Referencia de catálogo ECO de «Viejo»:",
  );
  assertThrows(() => anclajeDeTexto("sin secreto", s), ErrorPrompt);
  // un prompt con el anclaje sembrado explicito lo usa tal cual
  assert(
    promptRecuerdo(ctx, { id: idB, titulo: "Notas de ahorro", idioma: "es", anclaje: "ANCLAJE PROPIO" })
      .prompt.includes("ANCLAJE PROPIO"),
  );
  // controles: el codigo tiene el mismo aspecto y depende del indice y de la sal
  const c1 = codigoDeControl(1, "corrida-1");
  assertMatch(c1, /^[0-9A-F]{8}$/);
  assert(c1 !== codigoDeControl(2, "corrida-1") && c1 !== codigoDeControl(1, "corrida-2"));
  assertEquals(c1, codigoDeControl(1, "corrida-1"));
});
