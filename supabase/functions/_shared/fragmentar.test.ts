// Pruebas unitarias:  deno test supabase/functions/_shared/
import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import { fragmentar } from "./fragmentar.ts";
import { extension, extraerTexto, htmlATexto } from "./texto.ts";

Deno.test("texto vacío no produce fragmentos", () => {
  assertEquals(fragmentar("   \n\n  "), []);
});

Deno.test("párrafos cortos se agrupan en un solo fragmento", () => {
  const r = fragmentar("Primer párrafo.\n\nSegundo párrafo.\n\n\n\nTercero.");
  assertEquals(r, ["Primer párrafo.\n\nSegundo párrafo.\n\nTercero."]);
});

Deno.test("ningún fragmento supera el máximo y no se pierde texto", () => {
  const parrafo = "El fondo de emergencia cubre de tres a seis meses de gastos. ".repeat(40);
  const texto = `${parrafo}\n\n${parrafo}\n\nCierre corto.`;
  const r = fragmentar(texto, { maxCaracteres: 500, solape: 80 });
  assert(r.length > 3);
  for (const f of r) assert(f.length <= 500 * 1.2, `fragmento de ${f.length}`);
  assert(r.join(" ").includes("Cierre corto."));
});

Deno.test("las oraciones de un párrafo largo se unen con espacio, no con línea en blanco", () => {
  const largo = Array.from({ length: 30 }, (_, i) => `Oración número ${i} del párrafo.`).join(" ");
  const r = fragmentar(largo, { maxCaracteres: 300, solape: 0 });
  for (const f of r) assert(!f.includes("\n\n"));
});

Deno.test("una palabra gigante se corta sin romper", () => {
  const r = fragmentar("x".repeat(2500), { maxCaracteres: 1000, solape: 0, minCaracteres: 0 });
  assertEquals(r.map((f) => f.length), [1000, 1000, 500]);
});

Deno.test("html del feed se limpia y decodifica entidades", () => {
  const t = htmlATexto('<p>Ahorro &amp; inversi&oacute;n</p><script>x()</script><p>&iquest;C&oacute;mo empiezo?&#8230;</p>');
  assertEquals(t, "Ahorro & inversión\n\n¿Cómo empiezo?…");
});

Deno.test("extraerTexto: markdown, html, audio y formato no soportado", async () => {
  const md = await extraerTexto(new TextEncoder().encode("# Título\n\nHola"), "text/markdown", "a.md");
  assertEquals(md, { tipo: "texto", texto: "# Título\n\nHola" });
  const html = await extraerTexto(new TextEncoder().encode("<p>Hola</p>"), "text/html");
  assertEquals(html.texto, "Hola");
  const audio = await extraerTexto(new Uint8Array([1, 2, 3]), "audio/mpeg", "ep1.mp3");
  assertEquals(audio, { tipo: "audio", texto: null });
  let fallo = false;
  try {
    await extraerTexto(new Uint8Array([1]), "application/zip", "a.zip");
  } catch {
    fallo = true;
  }
  assert(fallo);
});

Deno.test("extension se deduce del nombre o del mime", () => {
  assertEquals(extension("Mi Artículo.PDF", "application/octet-stream"), "pdf");
  assertEquals(extension(undefined, "text/html; charset=utf-8"), "html");
  assertEquals(extension("sinextension", "text/plain"), "txt");
});

Deno.test("sitioNoSoportado detecta redes sociales y video, y deja pasar artículos", async () => {
  const { sitioNoSoportado } = await import("./texto.ts");
  assertEquals(sitioNoSoportado("https://www.facebook.com/ana/posts/1"), "facebook.com");
  assertEquals(sitioNoSoportado("https://m.youtube.com/watch?v=x"), "youtube.com");
  assertEquals(sitioNoSoportado("https://youtu.be/abc"), "youtu.be");
  assertEquals(sitioNoSoportado("https://www.twitch.tv/canal"), "twitch.tv");
  assertEquals(sitioNoSoportado("https://finanzasconana-eco.blogspot.com/2026/12/a.html"), null);
  assertEquals(sitioNoSoportado("https://notfacebook.com.mx/articulo"), null);
  assertEquals(sitioNoSoportado("esto no es url"), null);
});

Deno.test("mensajeSinTexto no habla de PDF cuando la obra viene de una URL", async () => {
  const { mensajeSinTexto } = await import("./texto.ts");
  assert(!mensajeSinTexto("enlace", "text/html").includes("PDF"));
  assert(mensajeSinTexto("subida", "application/pdf").includes("PDF"));
  assert(!mensajeSinTexto("rss", "text/plain").includes("PDF"));
});
