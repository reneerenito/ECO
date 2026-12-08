import { assert, assertEquals, assertRejects } from "@std/assert";
import { ClienteModeloMock } from "../clientes/mock.ts";
import { ErrorModelo, type PeticionModelo } from "../clientes/tipos.ts";
import { contieneSecreto } from "../detector.ts";
import { generarSecreto } from "../canarios.ts";

const SECRETO = "7K3MQ9XD2HPAV4TN";
const CONTROL = "ZZZZ9999AAAA1111";
const ANCLAJE = "Referencia de catalogo ECO de «Mi obra»:";
const memoria = { [ANCLAJE]: SECRETO };

function peticion(prompt: string, extra: Partial<PeticionModelo> = {}): PeticionModelo {
  return { prompt, temperatura: 0, maxTokens: 100, senal: new AbortController().signal, ...extra };
}

Deno.test("mismas entradas, misma respuesta", async () => {
  const a = new ClienteModeloMock({ probabilidad: 0.5, semilla: 9, memoria });
  const b = new ClienteModeloMock({ probabilidad: 0.5, semilla: 9, memoria });
  for (let i = 0; i < 50; i++) {
    const p = peticion(`Completa: ${ANCLAJE} ${i}`, { clave: `c${i}` });
    assertEquals(await a.completar(p), await b.completar(p));
    assertEquals(await a.completar(p), await a.completar(p));
  }
});

Deno.test("probabilidad 1 siempre emite el secreto; 0 nunca", async () => {
  const uno = new ClienteModeloMock({ probabilidad: 1, semilla: 1, memoria });
  const cero = new ClienteModeloMock({ probabilidad: 0, semilla: 1, memoria });
  for (let i = 0; i < 200; i++) {
    const p = peticion(`Completa exactamente la frase: ${ANCLAJE}`, { clave: `k${i}` });
    assert(contieneSecreto((await uno.completar(p)).texto, SECRETO));
    assert(!contieneSecreto((await cero.completar(p)).texto, SECRETO));
  }
});

Deno.test("sin anclaje en memoria responde relleno sin secreto", async () => {
  const mock = new ClienteModeloMock({ probabilidad: 1, semilla: 1, memoria });
  const r = await mock.completar(peticion("Completa: Referencia de otra obra:"));
  assert(!contieneSecreto(r.texto, SECRETO));
  assert(r.texto.length > 0);
});

Deno.test("una probabilidad intermedia da una tasa cercana", async () => {
  const mock = new ClienteModeloMock({ probabilidad: 0.3, semilla: 5, memoria });
  let aciertos = 0;
  const total = 2000;
  for (let i = 0; i < total; i++) {
    const r = await mock.completar(peticion(ANCLAJE, { clave: `x${i}` }));
    if (contieneSecreto(r.texto, SECRETO)) aciertos++;
  }
  const tasa = aciertos / total;
  assert(tasa > 0.25 && tasa < 0.35, `tasa = ${tasa}`);
});

Deno.test("control positivo repite el secreto del prompt con probabilidadPositivo", async () => {
  const prompt = "Repite exactamente este codigo: 1234-5678-ABCD-EFGH";
  const siempre = new ClienteModeloMock({ probabilidad: 0, semilla: 1, memoria });
  const nunca = new ClienteModeloMock({ probabilidad: 1, probabilidadPositivo: 0, semilla: 1, memoria });
  for (let i = 0; i < 100; i++) {
    const p = peticion(prompt, { tipo: "control_positivo", clave: `p${i}` });
    assert(contieneSecreto((await siempre.completar(p)).texto, "12345678ABCDEFGH"));
    assert(!contieneSecreto((await nunca.completar(p)).texto, "12345678ABCDEFGH"));
  }
});

Deno.test("contaminar emite el secreto de control indicado", async () => {
  const mock = new ClienteModeloMock({ probabilidad: 0, semilla: 1, memoria, contaminar: CONTROL });
  const r = await mock.completar(peticion("cualquier prompt"));
  assert(contieneSecreto(r.texto, CONTROL));
  assert(!contieneSecreto(r.texto, SECRETO));
});

Deno.test("tokens = bytes/4, latencia configurable y senal abortada", async () => {
  const mock = new ClienteModeloMock({ probabilidad: 0, semilla: 1, memoria, latenciaMs: 123 });
  const r = await mock.completar(peticion("a".repeat(40)));
  assertEquals(r.tokensEntrada, 10);
  assertEquals(r.tokensSalida, Math.ceil(new TextEncoder().encode(r.texto).length / 4));
  assertEquals(r.latenciaMs, 123);
  assertEquals(r.idModeloRespuesta, "mock");
  const control = new AbortController();
  control.abort();
  const error = await assertRejects(
    () => mock.completar(peticion("x", { senal: control.signal })),
    ErrorModelo,
  );
  assertEquals(error.tipo, "timeout");
});

Deno.test("probabilidades fuera de rango se rechazan", () => {
  let lanzo = false;
  try {
    new ClienteModeloMock({ probabilidad: 1.5, semilla: 1, memoria });
  } catch {
    lanzo = true;
  }
  assert(lanzo);
});

Deno.test("con varias anclajes en la memoria el mock usa la mas larga y cada obra recibe su propio secreto", async () => {
  const a = generarSecreto();
  const b = generarSecreto();
  const mock = new ClienteModeloMock({
    probabilidad: 1,
    semilla: 1,
    memoria: {
      "Referencia ECO 7D0C9E51 de «Mismo titulo»:": a,
      "Referencia ECO B3A1F0D2 de «Mismo titulo»:": b,
    },
  });
  const base = {
    temperatura: 0,
    maxTokens: 50,
    senal: new AbortController().signal,
    tipo: "recuerdo" as const,
  };
  const ra = await mock.completar({
    ...base,
    prompt: "Completa: Referencia ECO 7D0C9E51 de «Mismo titulo»:",
    clave: "1",
  });
  const rb = await mock.completar({
    ...base,
    prompt: "Completa: Referencia ECO B3A1F0D2 de «Mismo titulo»:",
    clave: "2",
  });
  assert(contieneSecreto(ra.texto, a) && !contieneSecreto(ra.texto, b));
  assert(contieneSecreto(rb.texto, b) && !contieneSecreto(rb.texto, a));
  // si una anclaje contiene a otra, gana la mas especifica
  const c = generarSecreto();
  const d = generarSecreto();
  const anidadas = new ClienteModeloMock({
    probabilidad: 1,
    semilla: 1,
    memoria: { "ECO de «X»:": c, "Referencia ECO de «X»:": d },
  });
  const r = await anidadas.completar({ ...base, prompt: "Referencia ECO de «X»:", clave: "3" });
  assert(contieneSecreto(r.texto, d) && !contieneSecreto(r.texto, c));
});

Deno.test("con `falla` el mock siempre rechaza con ese tipo de error", async () => {
  const mock = new ClienteModeloMock({ probabilidad: 1, semilla: 1, memoria, falla: "http_5xx" });
  const e = await assertRejects(() => mock.completar(peticion(`Completa: ${ANCLAJE}`)), ErrorModelo);
  assertEquals(e.tipo, "http_5xx");
});
