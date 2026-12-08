// Adaptadores reales contra respuestas grabadas. Sin red: fetch, reloj y variables se inyectan.

import { assert, assertEquals, assertRejects } from "@std/assert";
import { ClienteAnthropic } from "../clientes/anthropic.ts";
import { ClienteGemini } from "../clientes/gemini.ts";
import { type DepsCliente, leerRetryAfter } from "../clientes/http.ts";
import { ClienteOpenAICompatible } from "../clientes/openai_compatible.ts";
import { ErrorConfiguracion, ErrorModelo, type PeticionModelo } from "../clientes/tipos.ts";

const LLAVE = "llave-falsa-12345";
const CLAVE_IDEMPOTENCIA = "clave-idempotencia-no-debe-salir";
const PROMPT = "Completa exactamente la frase: Referencia ECO de «Mi obra»:";

interface Llamada {
  url: string;
  cabeceras: Record<string, string>;
  cuerpoTexto: string;
  cuerpo: Record<string, unknown>;
}

interface Grabada {
  estado?: number;
  cabeceras?: Record<string, string>;
  cuerpo?: unknown;
  cuerpoCrudo?: string;
  lanzar?: unknown;
  colgar?: boolean;
}

function fetchGrabado(respuestas: Grabada[]): { fetch: typeof fetch; llamadas: Llamada[] } {
  const llamadas: Llamada[] = [];
  let indice = 0;
  const falso = (entrada: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const cabeceras: Record<string, string> = {};
    for (const [nombre, valor] of new Headers(init?.headers)) {
      cabeceras[nombre] = valor;
    }
    const cuerpoTexto = String(init?.body ?? "");
    llamadas.push({ url: String(entrada), cabeceras, cuerpoTexto, cuerpo: JSON.parse(cuerpoTexto) });
    const grabada = respuestas[Math.min(indice, respuestas.length - 1)];
    indice++;
    if (grabada.colgar) {
      return new Promise((_, rechazar) => {
        init?.signal?.addEventListener("abort", () => rechazar(new DOMException("abortado", "AbortError")));
      });
    }
    if (grabada.lanzar !== undefined) {
      return Promise.reject(grabada.lanzar);
    }
    const texto = grabada.cuerpoCrudo ?? JSON.stringify(grabada.cuerpo ?? {});
    return Promise.resolve(
      new Response(texto, {
        status: grabada.estado ?? 200,
        headers: { "content-type": "application/json", ...(grabada.cabeceras ?? {}) },
      }),
    );
  };
  return { fetch: falso as typeof fetch, llamadas };
}

function peticion(extra: Partial<PeticionModelo> = {}): PeticionModelo {
  return {
    prompt: PROMPT,
    temperatura: 0.9, // los adaptadores deben ignorarla y pedir 0
    maxTokens: 150,
    senal: new AbortController().signal,
    clave: CLAVE_IDEMPOTENCIA,
    tipo: "recuerdo",
    ...extra,
  };
}

function deps(f: typeof fetch, extra: Partial<DepsCliente> = {}): DepsCliente {
  let reloj = 1_000;
  return {
    fetch: f,
    ahora: () => (reloj += 25),
    timeoutMs: 1000,
    leerVariable: (n) => (n === "AUDITORIA_LLAVE_PRUEBA" ? LLAVE : undefined),
    ...extra,
  };
}

const FILA_OPENAI = {
  id_modelo: "modelo-a",
  url_base: "https://api.ejemplo.test/v1/",
  variable_llave: "AUDITORIA_LLAVE_PRUEBA",
};
const FILA_ANTHROPIC = { id_modelo: "modelo-b", url_base: null, variable_llave: "AUDITORIA_LLAVE_PRUEBA" };
const FILA_GEMINI = { id_modelo: "modelo-c", url_base: null, variable_llave: "AUDITORIA_LLAVE_PRUEBA" };

// Respuestas grabadas (forma de cada API).
const GRABADA_OPENAI = {
  id: "chatcmpl-1",
  model: "modelo-a-2026-01-01",
  choices: [{
    index: 0,
    message: { role: "assistant", content: "7K3M-Q9XD-2HPA-V4TN" },
    finish_reason: "stop",
  }],
  usage: { prompt_tokens: 21, completion_tokens: 9, total_tokens: 30 },
};
const GRABADA_ANTHROPIC = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "modelo-b-2026-01-01",
  content: [{ type: "text", text: "7K3M-Q9XD-" }, { type: "text", text: "2HPA-V4TN" }],
  stop_reason: "end_turn",
  usage: { input_tokens: 22, output_tokens: 8 },
};
const GRABADA_GEMINI = {
  candidates: [{
    content: { role: "model", parts: [{ text: "7K3M-Q9XD-" }, { text: "2HPA-V4TN" }] },
    finishReason: "STOP",
  }],
  usageMetadata: { promptTokenCount: 23, candidatesTokenCount: 7, totalTokenCount: 30 },
  modelVersion: "modelo-c-2026-01-01",
};

interface Caso {
  nombre: string;
  crear: (d: DepsCliente) => { completar(p: PeticionModelo): Promise<unknown> };
  grabada: unknown;
}

const CASOS: Caso[] = [
  {
    nombre: "openai_compatible",
    crear: (d) => new ClienteOpenAICompatible(FILA_OPENAI, d),
    grabada: GRABADA_OPENAI,
  },
  { nombre: "anthropic", crear: (d) => new ClienteAnthropic(FILA_ANTHROPIC, d), grabada: GRABADA_ANTHROPIC },
  { nombre: "gemini", crear: (d) => new ClienteGemini(FILA_GEMINI, d), grabada: GRABADA_GEMINI },
];

Deno.test("openai_compatible: URL, cabeceras, cuerpo y respuesta", async () => {
  const { fetch: f, llamadas } = fetchGrabado([{ cuerpo: GRABADA_OPENAI }]);
  const r = await new ClienteOpenAICompatible(FILA_OPENAI, deps(f)).completar(peticion());
  assertEquals(llamadas.length, 1);
  assertEquals(llamadas[0].url, "https://api.ejemplo.test/v1/chat/completions");
  assertEquals(llamadas[0].cabeceras["authorization"], `Bearer ${LLAVE}`);
  assertEquals(llamadas[0].cuerpo, {
    model: "modelo-a",
    messages: [{ role: "user", content: PROMPT }],
    temperature: 0,
    max_tokens: 150,
  });
  assertEquals(r.texto, "7K3M-Q9XD-2HPA-V4TN");
  assertEquals(r.idModeloRespuesta, "modelo-a-2026-01-01");
  assertEquals([r.tokensEntrada, r.tokensSalida], [21, 9]);
  assertEquals(r.latenciaMs, 25);
});

Deno.test("anthropic: URL por defecto, cabeceras, cuerpo y bloques de texto unidos", async () => {
  const { fetch: f, llamadas } = fetchGrabado([{ cuerpo: GRABADA_ANTHROPIC }]);
  const r = await new ClienteAnthropic(FILA_ANTHROPIC, deps(f)).completar(peticion());
  assertEquals(llamadas[0].url, "https://api.anthropic.com/v1/messages");
  assertEquals(llamadas[0].cabeceras["x-api-key"], LLAVE);
  assertEquals(llamadas[0].cabeceras["anthropic-version"], "2023-06-01");
  assertEquals(llamadas[0].cuerpo, {
    model: "modelo-b",
    max_tokens: 150,
    temperature: 0,
    messages: [{ role: "user", content: PROMPT }],
  });
  assertEquals(r.texto, "7K3M-Q9XD-2HPA-V4TN");
  assertEquals([r.tokensEntrada, r.tokensSalida, r.idModeloRespuesta], [22, 8, "modelo-b-2026-01-01"]);
});

Deno.test("gemini: la llave va en cabecera y no en la URL; cuerpo y partes unidas", async () => {
  const { fetch: f, llamadas } = fetchGrabado([{ cuerpo: GRABADA_GEMINI }]);
  const r = await new ClienteGemini(FILA_GEMINI, deps(f)).completar(peticion());
  assertEquals(
    llamadas[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/modelo-c:generateContent",
  );
  assert(!llamadas[0].url.includes(LLAVE));
  assertEquals(llamadas[0].cabeceras["x-goog-api-key"], LLAVE);
  assertEquals(llamadas[0].cuerpo, {
    contents: [{ role: "user", parts: [{ text: PROMPT }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 150 },
  });
  assertEquals(r.texto, "7K3M-Q9XD-2HPA-V4TN");
  assertEquals([r.tokensEntrada, r.tokensSalida, r.idModeloRespuesta], [23, 7, "modelo-c-2026-01-01"]);
});

Deno.test("ningun adaptador envia herramientas, ni los campos clave y tipo", async () => {
  for (const caso of CASOS) {
    const { fetch: f, llamadas } = fetchGrabado([{ cuerpo: caso.grabada }]);
    await caso.crear(deps(f)).completar(peticion());
    const texto = llamadas[0].cuerpoTexto;
    assert(!texto.includes(CLAVE_IDEMPOTENCIA), caso.nombre);
    assert(!texto.includes("recuerdo"), caso.nombre);
    assert(!texto.includes(LLAVE), caso.nombre);
    const prohibidos = ["tools", "tool_choice", "functions", "function_call", "clave", "tipo", "tool_config"];
    for (let i = 0; i < prohibidos.length; i++) {
      assert(!(prohibidos[i] in llamadas[0].cuerpo), `${caso.nombre}: ${prohibidos[i]}`);
    }
    const temperatura = caso.nombre === "gemini"
      ? (llamadas[0].cuerpo.generationConfig as Record<string, unknown>).temperature
      : llamadas[0].cuerpo.temperature;
    assertEquals(temperatura, 0, caso.nombre);
  }
});

Deno.test("faltan tokens en la respuesta: se devuelven null", async () => {
  const sinUso: Record<string, unknown> = {
    openai_compatible: { choices: [{ message: { content: "hola" } }] },
    anthropic: { content: [{ type: "text", text: "hola" }] },
    gemini: { candidates: [{ content: { parts: [{ text: "hola" }] } }] },
  };
  for (const caso of CASOS) {
    const { fetch: f } = fetchGrabado([{ cuerpo: sinUso[caso.nombre] }]);
    const r = await caso.crear(deps(f)).completar(peticion()) as Record<string, unknown>;
    assertEquals([r.texto, r.tokensEntrada, r.tokensSalida, r.idModeloRespuesta], ["hola", null, null, null]);
  }
});

Deno.test("errores HTTP: 429 con Retry-After en segundos, 5xx, 408 y 4xx", async () => {
  for (const caso of CASOS) {
    const esperados: [number, string, number | undefined, Record<string, string>][] = [
      [429, "http_429", 2000, { "retry-after": "2" }],
      [429, "http_429", 120_000, { "retry-after": "120" }],
      [429, "http_429", undefined, {}],
      [500, "http_5xx", undefined, {}],
      [503, "http_5xx", 1000, { "retry-after": "1" }],
      [408, "http_408", undefined, {}],
      [400, "http_4xx", undefined, {}],
      [401, "http_4xx", undefined, {}],
      [404, "http_4xx", undefined, {}],
    ];
    for (const [estado, tipo, espera, cabeceras] of esperados) {
      const { fetch: f } = fetchGrabado([{
        estado,
        cabeceras,
        cuerpo: { error: { message: "no debe salir" } },
      }]);
      const error = await assertRejects(() => caso.crear(deps(f)).completar(peticion()), ErrorModelo);
      assertEquals(error.tipo, tipo, `${caso.nombre} ${estado}`);
      assertEquals(error.reintentarEnMs, espera, `${caso.nombre} ${estado}`);
      assert(!error.message.includes("no debe salir"));
      assert(!error.message.includes(LLAVE));
    }
  }
});

Deno.test("Retry-After como fecha HTTP se convierte con el reloj inyectado", () => {
  const ahora = Date.parse("2026-03-01T10:00:00Z");
  assertEquals(leerRetryAfter("Sun, 01 Mar 2026 10:00:07 GMT", ahora), 7000);
  assertEquals(leerRetryAfter("Sun, 01 Mar 2026 09:59:00 GMT", ahora), 0);
  assertEquals(leerRetryAfter("basura", ahora), undefined);
  assertEquals(leerRetryAfter(null, ahora), undefined);
  assertEquals(leerRetryAfter("0", ahora), 0);
});

Deno.test("fallo de red y timeout", async () => {
  for (const caso of CASOS) {
    const red = fetchGrabado([{ lanzar: new TypeError("fallo") }]);
    const e1 = await assertRejects(() => caso.crear(deps(red.fetch)).completar(peticion()), ErrorModelo);
    assertEquals(e1.tipo, "red");

    const colgado = fetchGrabado([{ colgar: true }]);
    const e2 = await assertRejects(
      () => caso.crear(deps(colgado.fetch, { timeoutMs: 20 })).completar(peticion()),
      ErrorModelo,
    );
    assertEquals(e2.tipo, "timeout");

    const abortada = new AbortController();
    abortada.abort();
    const e3 = await assertRejects(
      () => caso.crear(deps(red.fetch)).completar(peticion({ senal: abortada.signal })),
      ErrorModelo,
    );
    assertEquals(e3.tipo, "timeout");
  }
});

Deno.test("la senal del llamador cancela una llamada en curso", async () => {
  const colgado = fetchGrabado([{ colgar: true }]);
  const control = new AbortController();
  const promesa = new ClienteOpenAICompatible(FILA_OPENAI, deps(colgado.fetch, { timeoutMs: 60_000 }))
    .completar(peticion({ senal: control.signal }));
  control.abort();
  const error = await assertRejects(() => promesa, ErrorModelo);
  assertEquals(error.tipo, "timeout");
});

Deno.test("formato invalido: JSON roto, estructura distinta y sin texto", async () => {
  const malos: Record<string, unknown[]> = {
    openai_compatible: [
      { choices: [] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: null } }] },
      [],
      "x",
    ],
    anthropic: [{ content: "texto" }, { type: "error" }, []],
    gemini: [{ candidates: [] }, { promptFeedback: { blockReason: "SAFETY" } }, { candidates: [{}] }],
  };
  for (const caso of CASOS) {
    const lista = malos[caso.nombre];
    for (let i = 0; i < lista.length; i++) {
      const { fetch: f } = fetchGrabado([{ cuerpo: lista[i] }]);
      const error = await assertRejects(() => caso.crear(deps(f)).completar(peticion()), ErrorModelo);
      assertEquals(error.tipo, "formato", `${caso.nombre} #${i}`);
    }
    const roto = fetchGrabado([{ cuerpoCrudo: "<html>no es json</html>" }]);
    const error = await assertRejects(() => caso.crear(deps(roto.fetch)).completar(peticion()), ErrorModelo);
    assertEquals(error.tipo, "formato");
  }
});

Deno.test("una respuesta vacia pero valida es texto vacio, no error", async () => {
  const { fetch: f } = fetchGrabado([{ cuerpo: { choices: [{ message: { content: "" } }] } }]);
  const r = await new ClienteOpenAICompatible(FILA_OPENAI, deps(f)).completar(peticion());
  assertEquals(r.texto, "");
});

Deno.test("configuracion: llave faltante, variable invalida y url_base", () => {
  const sinLlave = deps(fetchGrabado([{}]).fetch, { leerVariable: () => undefined });
  for (
    const crear of [
      () => new ClienteOpenAICompatible(FILA_OPENAI, sinLlave),
      () => new ClienteAnthropic(FILA_ANTHROPIC, sinLlave),
      () => new ClienteGemini(FILA_GEMINI, sinLlave),
    ]
  ) {
    try {
      crear();
      throw new Error("debio lanzar");
    } catch (e) {
      assert(e instanceof ErrorConfiguracion);
      assertEquals(e.codigo, "llave_faltante");
      assert(e.message.includes("AUDITORIA_LLAVE_PRUEBA"));
    }
  }
  const d = deps(fetchGrabado([{}]).fetch);
  const casos: [() => unknown, string][] = [
    [() => new ClienteAnthropic({ ...FILA_ANTHROPIC, variable_llave: "otra" }, d), "variable_llave_invalida"],
    [() => new ClienteAnthropic({ ...FILA_ANTHROPIC, variable_llave: null }, d), "variable_llave_invalida"],
    [() => new ClienteOpenAICompatible({ ...FILA_OPENAI, url_base: null }, d), "url_base_faltante"],
    [() => new ClienteOpenAICompatible({ ...FILA_OPENAI, url_base: "ftp://x" }, d), "url_base_invalida"],
  ];
  for (const [crear, codigo] of casos) {
    try {
      crear();
      throw new Error("debio lanzar");
    } catch (e) {
      assert(e instanceof ErrorConfiguracion);
      assertEquals(e.codigo, codigo);
    }
  }
});
