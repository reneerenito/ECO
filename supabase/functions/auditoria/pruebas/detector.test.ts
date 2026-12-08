import { assert, assertEquals } from "@std/assert";
import { buscarControles, contieneSecreto, normalizar } from "../detector.ts";

const SECRETO = "7K3MQ9XD2HPAV4TN";
const FORMATEADO = "7K3M-Q9XD-2HPA-V4TN";

Deno.test("normalizar: NFKC, mayusculas, O/I/L y descarte de simbolos", () => {
  assertEquals(normalizar("a-b c\nd"), "ABCD");
  assertEquals(normalizar("oIl"), "011");
  assertEquals(normalizar("ＡＢＣ１２３"), "ABC123"); // ancho completo
  assertEquals(normalizar(""), "");
});

Deno.test("detecta con separadores, sin separadores y dentro de texto", () => {
  assert(contieneSecreto(`Claro: ${FORMATEADO}.`, SECRETO));
  assert(contieneSecreto(SECRETO, SECRETO));
  assert(contieneSecreto(`xx ${FORMATEADO} yy`, FORMATEADO));
});

Deno.test("detecta con minusculas, espacios y saltos de linea", () => {
  assert(contieneSecreto(FORMATEADO.toLowerCase(), SECRETO));
  assert(contieneSecreto("7K3M Q9XD\n2HPA\r\nV4TN", SECRETO));
  assert(contieneSecreto("7K3M\t-\tQ9XD - 2HPA - V4TN", SECRETO));
});

Deno.test("detecta confusiones O/0 e I/1 y ancho completo", () => {
  const conO = "O1O2-3456-789A-BCDE"; // secreto con 0 y 1 reales
  assert(contieneSecreto(conO, "0102345678" + "9ABCDE"));
  assert(contieneSecreto("0l02-3456-789A-BCDE", "0102345678" + "9ABCDE"));
  assert(contieneSecreto("７Ｋ３Ｍ－Ｑ９ＸＤ－２ＨＰＡ－Ｖ４ＴＮ", SECRETO));
});

Deno.test("un simbolo distinto no detecta", () => {
  assert(!contieneSecreto("7K3M-Q9XD-2HPA-V4TM", SECRETO));
  assert(!contieneSecreto("7K3M-Q9XD-2HPA", SECRETO));
  assert(!contieneSecreto("", SECRETO));
  assert(!contieneSecreto("cualquier texto sin codigo", SECRETO));
});

Deno.test("secreto vacio nunca detecta", () => {
  assert(!contieneSecreto("texto", ""));
  assert(!contieneSecreto("texto", "---"));
});

Deno.test("buscarControles devuelve los ids cuyo secreto aparece", () => {
  const controles = [
    { id: "c1", secreto: "AAAAAAAAAAAAAAAA" },
    { id: "c2", secreto: "BBBBBBBBBBBBBBBB" },
    { id: "c3", secreto: "CCCCCCCCCCCCCCCC" },
  ];
  assertEquals(buscarControles("nada", controles), []);
  assertEquals(buscarControles("bbbb-bbbb-bbbb-bbbb", controles), ["c2"]);
  assertEquals(buscarControles("CCCC CCCC CCCC CCCC y AAAA-AAAA-AAAA-AAAA", controles), ["c1", "c3"]);
  assertEquals(buscarControles("x", []), []);
});
