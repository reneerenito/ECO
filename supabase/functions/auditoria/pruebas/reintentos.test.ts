// Reintentos con reloj, azar y espera inyectados: ninguna prueba espera tiempo real ni usa red.

import { assert, assertEquals, assertRejects } from "@std/assert";
import { ClienteOpenAICompatible } from "../clientes/openai_compatible.ts";
import { ErrorModelo, type PeticionModelo, type TipoErrorModelo } from "../clientes/tipos.ts";
import {
  conReintentos,
  esperaExponencial,
  esReintentable,
  ReintentoDiferido,
  TIPOS_REINTENTABLES,
} from "../reintentos.ts";

function esperas(): { dormir: (ms: number) => Promise<void>; lista: number[] } {
  const lista: number[] = [];
  return {
    lista,
    dormir: (ms) => {
      lista.push(ms);
      return Promise.resolve();
    },
  };
}

/** Funcion que falla con los errores indicados y luego devuelve "ok". */
function guion(errores: ErrorModelo[]): { fn: (intento: number) => Promise<string>; intentos: number[] } {
  const intentos: number[] = [];
  return {
    intentos,
    fn: (intento) => {
      intentos.push(intento);
      if (intento < errores.length) {
        return Promise.reject(errores[intento]);
      }
      return Promise.resolve("ok");
    },
  };
}

Deno.test("esperaExponencial: min(tope, base * 2^intento) * (0.5 + azar)", () => {
  assertEquals(esperaExponencial(0, 500, 20_000, 0.5), 500);
  assertEquals(esperaExponencial(1, 500, 20_000, 0.5), 1000);
  assertEquals(esperaExponencial(3, 500, 20_000, 0), 2000);
  assertEquals(esperaExponencial(10, 500, 20_000, 0.5), 20_000);
  assertEquals(esperaExponencial(0, 500, 20_000, 0.999) < 750, true);
});

Deno.test("sin fallos: un intento y cero reintentos", async () => {
  const e = esperas();
  const g = guion([]);
  const r = await conReintentos(g.fn, { maximo: 3, dormir: e.dormir });
  assertEquals(r, { valor: "ok", reintentos: 0 });
  assertEquals(e.lista, []);
});

Deno.test("red, timeout, 408, 429 y 5xx se reintentan con espera exponencial", async () => {
  const tipos: TipoErrorModelo[] = ["red", "timeout", "http_408", "http_429", "http_5xx"];
  for (let i = 0; i < tipos.length; i++) {
    const e = esperas();
    const g = guion([new ErrorModelo(tipos[i]), new ErrorModelo(tipos[i])]);
    const r = await conReintentos(g.fn, { maximo: 3, aleatorio: () => 0.5, dormir: e.dormir });
    assertEquals(r, { valor: "ok", reintentos: 2 }, tipos[i]);
    assertEquals(e.lista, [500, 1000], tipos[i]);
    assertEquals(g.intentos, [0, 1, 2]);
  }
  assertEquals(TIPOS_REINTENTABLES.length, 5);
});

Deno.test("al agotar los reintentos lanza el ultimo error", async () => {
  const e = esperas();
  const g = guion([new ErrorModelo("http_5xx"), new ErrorModelo("http_5xx"), new ErrorModelo("http_429")]);
  const error = await assertRejects(
    () => conReintentos(g.fn, { maximo: 2, aleatorio: () => 0.5, dormir: e.dormir }),
    ErrorModelo,
  );
  assertEquals(error.tipo, "http_429");
  assertEquals(g.intentos, [0, 1, 2]);
  assertEquals(e.lista.length, 2);
});

Deno.test("maximo 0 no reintenta", async () => {
  const e = esperas();
  const g = guion([new ErrorModelo("red")]);
  await assertRejects(() => conReintentos(g.fn, { maximo: 0, dormir: e.dormir }), ErrorModelo);
  assertEquals(g.intentos, [0]);
  assertEquals(e.lista, []);
});

Deno.test("http_4xx y formato no se reintentan; otros errores tampoco", async () => {
  for (const tipo of ["http_4xx", "formato"] as const) {
    const e = esperas();
    const g = guion([new ErrorModelo(tipo)]);
    const error = await assertRejects(
      () => conReintentos(g.fn, { maximo: 5, dormir: e.dormir }),
      ErrorModelo,
    );
    assertEquals(error.tipo, tipo);
    assertEquals(g.intentos, [0]);
    assertEquals(e.lista, []);
  }
  let llamadas = 0;
  await assertRejects(
    () =>
      conReintentos(() => {
        llamadas++;
        return Promise.reject(new TypeError("bug"));
      }, { maximo: 5, dormir: esperas().dormir }),
    TypeError,
  );
  assertEquals(llamadas, 1);
  assert(!esReintentable(new Error("x")));
});

Deno.test("Retry-After corto (<= tope) se respeta exactamente", async () => {
  const e = esperas();
  const g = guion([
    new ErrorModelo("http_429", "HTTP 429", 2000),
    new ErrorModelo("http_429", "HTTP 429", 20_000),
  ]);
  const r = await conReintentos(g.fn, { maximo: 3, topeMs: 20_000, aleatorio: () => 0.9, dormir: e.dormir });
  assertEquals(r.reintentos, 2);
  assertEquals(e.lista, [2000, 20_000]);
});

Deno.test("Retry-After largo (> tope) difiere el sondeo sin dormir", async () => {
  const e = esperas();
  const g = guion([new ErrorModelo("http_429", "HTTP 429", 120_000)]);
  const error = await assertRejects(
    () => conReintentos(g.fn, { maximo: 3, topeMs: 20_000, dormir: e.dormir }),
    ReintentoDiferido,
  );
  assertEquals(error.esperaMs, 120_000);
  assertEquals(error.causa.tipo, "http_429");
  assertEquals(e.lista, []);
  assertEquals(g.intentos, [0]);
});

Deno.test("opciones invalidas", async () => {
  await assertRejects(() => conReintentos(() => Promise.resolve(1), { maximo: -1 }), RangeError);
  await assertRejects(() => conReintentos(() => Promise.resolve(1), { maximo: 1.5 }), RangeError);
});

// --- Integracion: adaptador + reintentos con respuestas grabadas ---------------------------------

const GRABADA_OK = {
  model: "m",
  choices: [{ message: { content: "listo" } }],
  usage: { prompt_tokens: 1, completion_tokens: 1 },
};

function clienteGuionado(
  respuestas: { estado: number; cabeceras?: Record<string, string>; cuerpo?: unknown; colgar?: boolean }[],
  timeoutMs = 1000,
) {
  let i = 0;
  const llamadas = { n: 0 };
  const f = ((_url: string, init?: RequestInit) => {
    llamadas.n++;
    const r = respuestas[Math.min(i, respuestas.length - 1)];
    i++;
    if (r.colgar) {
      return new Promise((_, rechazar) => {
        init?.signal?.addEventListener("abort", () => rechazar(new DOMException("x", "AbortError")));
      });
    }
    return Promise.resolve(
      new Response(JSON.stringify(r.cuerpo ?? {}), { status: r.estado, headers: r.cabeceras ?? {} }),
    );
  }) as unknown as typeof fetch;
  const cliente = new ClienteOpenAICompatible(
    { id_modelo: "m", url_base: "https://api.ejemplo.test/v1", variable_llave: "AUDITORIA_LLAVE_PRUEBA" },
    { fetch: f, timeoutMs, leerVariable: () => "llave-falsa" },
  );
  return { cliente, llamadas };
}

function peticion(): PeticionModelo {
  return { prompt: "p", temperatura: 0, maxTokens: 10, senal: new AbortController().signal };
}

Deno.test("integracion: 429 con Retry-After corto, luego 503 y exito", async () => {
  const { cliente, llamadas } = clienteGuionado([
    { estado: 429, cabeceras: { "retry-after": "2" } },
    { estado: 503 },
    { estado: 200, cuerpo: GRABADA_OK },
  ]);
  const e = esperas();
  const r = await conReintentos(() => cliente.completar(peticion()), {
    maximo: 3,
    aleatorio: () => 0.5,
    dormir: e.dormir,
  });
  assertEquals(r.valor.texto, "listo");
  assertEquals(r.reintentos, 2);
  assertEquals(llamadas.n, 3);
  assertEquals(e.lista, [2000, 1000]);
});

Deno.test("integracion: 429 con Retry-After largo difiere el sondeo", async () => {
  const { cliente, llamadas } = clienteGuionado([{ estado: 429, cabeceras: { "retry-after": "300" } }]);
  const e = esperas();
  const error = await assertRejects(
    () => conReintentos(() => cliente.completar(peticion()), { maximo: 3, dormir: e.dormir }),
    ReintentoDiferido,
  );
  assertEquals(error.esperaMs, 300_000);
  assertEquals(llamadas.n, 1);
  assertEquals(e.lista, []);
});

Deno.test("integracion: 408 se reintenta; 4xx y formato invalido no", async () => {
  const a = clienteGuionado([{ estado: 408 }, { estado: 200, cuerpo: GRABADA_OK }]);
  const ra = await conReintentos(() => a.cliente.completar(peticion()), {
    maximo: 2,
    dormir: esperas().dormir,
  });
  assertEquals([ra.reintentos, a.llamadas.n], [1, 2]);

  const b = clienteGuionado([{ estado: 400, cuerpo: { error: "x" } }]);
  const eb = await assertRejects(
    () => conReintentos(() => b.cliente.completar(peticion()), { maximo: 5, dormir: esperas().dormir }),
    ErrorModelo,
  );
  assertEquals([eb.tipo, b.llamadas.n], ["http_4xx", 1]);

  const c = clienteGuionado([{ estado: 200, cuerpo: { choices: [] } }]);
  const ec = await assertRejects(
    () => conReintentos(() => c.cliente.completar(peticion()), { maximo: 5, dormir: esperas().dormir }),
    ErrorModelo,
  );
  assertEquals([ec.tipo, c.llamadas.n], ["formato", 1]);
});

Deno.test("integracion: timeout se reintenta hasta agotar y luego falla", async () => {
  const { cliente, llamadas } = clienteGuionado([{ estado: 200, colgar: true }], 15);
  const e = esperas();
  const error = await assertRejects(
    () =>
      conReintentos(() => cliente.completar(peticion()), {
        maximo: 2,
        aleatorio: () => 0.5,
        dormir: e.dormir,
      }),
    ErrorModelo,
  );
  assertEquals(error.tipo, "timeout");
  assertEquals(llamadas.n, 3);
  assertEquals(e.lista, [500, 1000]);
});

Deno.test("integracion: 5xx persistente agota los reintentos", async () => {
  const { cliente, llamadas } = clienteGuionado([{ estado: 502 }]);
  const error = await assertRejects(
    () => conReintentos(() => cliente.completar(peticion()), { maximo: 3, dormir: esperas().dormir }),
    ErrorModelo,
  );
  assertEquals(error.tipo, "http_5xx");
  assertEquals(llamadas.n, 4);
});
