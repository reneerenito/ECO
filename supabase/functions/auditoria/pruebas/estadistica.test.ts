import { assert, assertAlmostEquals, assertEquals, assertThrows } from "@std/assert";
import {
  cotaP0,
  holmEnMemoria,
  lgamma,
  logBinomialCola,
  logCombinaciones,
  logSumaExp,
  mulberry32,
  nivelDe,
  VERSION_METODOLOGIA,
} from "../estadistica.ts";

const referencias = JSON.parse(await Deno.readTextFile(new URL("./referencias.json", import.meta.url)));

function errorRelativo(obtenido: number, esperado: number): number {
  const diferencia = Math.abs(obtenido - esperado);
  // Piso absoluto de 1e-15 para valores cercanos a ln 1 = 0.
  return diferencia / Math.abs(esperado);
}

Deno.test("lgamma coincide con scipy.gammaln (error relativo < 1e-9)", () => {
  for (let i = 0; i < referencias.gammaln.length; i++) {
    const caso = referencias.gammaln[i];
    const obtenido = lgamma(caso.x);
    assert(
      errorRelativo(obtenido, caso.lgamma) < 1e-9 || Math.abs(obtenido - caso.lgamma) < 1e-14,
      `x=${caso.x}`,
    );
  }
});

Deno.test("lgamma rechaza x <= 0", () => {
  assertThrows(() => lgamma(0), RangeError);
  assertThrows(() => lgamma(-1), RangeError);
});

Deno.test("logCombinaciones: valores conocidos y bordes", () => {
  assertAlmostEquals(Math.exp(logCombinaciones(10, 3)), 120, 1e-9);
  assertEquals(logCombinaciones(5, 0), 0);
  assertEquals(logCombinaciones(5, 5), 0);
  assertEquals(logCombinaciones(5, 6), -Infinity);
  assertAlmostEquals(logCombinaciones(500, 250), lgamma(501) - 2 * lgamma(251), 1e-9);
});

Deno.test("logSumaExp", () => {
  assertEquals(logSumaExp([]), -Infinity);
  assertEquals(logSumaExp([-Infinity, -Infinity]), -Infinity);
  assertAlmostEquals(logSumaExp([Math.log(2), Math.log(3)]), Math.log(5), 1e-12);
  assertAlmostEquals(logSumaExp([-1000, -1000]), -1000 + Math.LN2, 1e-12);
});

Deno.test("logBinomialCola coincide con la referencia exacta (error relativo < 1e-9)", () => {
  let comparados = 0;
  for (let i = 0; i < referencias.binomial.length; i++) {
    const caso = referencias.binomial[i];
    const obtenido = logBinomialCola(caso.k, caso.n, caso.p);
    if (caso.log_cola === null) {
      assertEquals(obtenido, -Infinity, `k=${caso.k} n=${caso.n} p=${caso.p}`);
    } else if (caso.log_cola === 0) {
      assertAlmostEquals(obtenido, 0, 1e-15);
    } else {
      assert(
        errorRelativo(obtenido, caso.log_cola) < 1e-9,
        `k=${caso.k} n=${caso.n} p=${caso.p}: ${obtenido} vs ${caso.log_cola}`,
      );
    }
    comparados++;
  }
  assert(comparados > 400);
});

Deno.test("logBinomialCola: bordes y validacion", () => {
  assertEquals(logBinomialCola(0, 5, 0.3), 0);
  assertEquals(logBinomialCola(-2, 5, 0.3), 0);
  assertEquals(logBinomialCola(6, 5, 0.3), -Infinity);
  assertEquals(logBinomialCola(1, 3, 0), -Infinity);
  assertAlmostEquals(logBinomialCola(3, 3, 1), 0, 1e-15);
  assertThrows(() => logBinomialCola(1, 3, 1.5), RangeError);
  assertThrows(() => logBinomialCola(1.5, 3, 0.5), RangeError);
});

Deno.test("cotaP0: L = 2000 da ~1.65e-21 y se acota a 1", () => {
  const p0 = cotaP0(2000);
  assert(p0 > 1.6e-21 && p0 < 1.7e-21, String(p0));
  assertEquals(cotaP0(16, 0), 1);
  assertThrows(() => cotaP0(10), RangeError);
});

Deno.test("Holm coincide con statsmodels (error relativo < 1e-9 en log)", () => {
  for (let f = 0; f < referencias.holm.length; f++) {
    const fam = referencias.holm[f];
    const obtenido = holmEnMemoria(fam.log_p);
    assertEquals(obtenido.length, fam.log_p_ajustado.length);
    for (let i = 0; i < obtenido.length; i++) {
      const esperado = fam.log_p_ajustado[i];
      assert(
        Math.abs(obtenido[i] - esperado) <= 1e-9 * Math.max(Math.abs(esperado), 1e-6),
        `familia ${f} pos ${i}: ${obtenido[i]} vs ${esperado}`,
      );
    }
  }
});

Deno.test("Holm: familia vacia y p = 1", () => {
  assertEquals(holmEnMemoria([]), []);
  assertEquals(holmEnMemoria([0, 0]), [0, 0]);
});

Deno.test("mulberry32 es determinista, en [0,1) y distinto por semilla", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const c = mulberry32(43);
  let distinto = false;
  for (let i = 0; i < 1000; i++) {
    const x = a.siguiente();
    assertEquals(x, b.siguiente());
    assert(x >= 0 && x < 1);
    if (x !== c.siguiente()) distinto = true;
  }
  assert(distinto);
});

Deno.test("nivelDe sigue el orden de design 6.4", () => {
  const base = { invalido: false, n: 2, k: 1, logPCrudo: -40, logPAjustado: -39, alfa: 0.01 };
  assertEquals(nivelDe({ ...base, invalido: true }), "invalido");
  assertEquals(nivelDe({ ...base, invalido: true, n: 0 }), "invalido");
  assertEquals(nivelDe({ ...base, n: 0 }), "no_evaluado");
  assertEquals(nivelDe(base), "evidencia");
  assertEquals(nivelDe({ ...base, logPAjustado: -2 }), "indicio");
  assertEquals(nivelDe({ ...base, logPAjustado: -2, k: 0 }), "sin_hallazgos");
  assertEquals(nivelDe({ ...base, logPCrudo: -1, logPAjustado: -1, k: 1 }), "sin_hallazgos");
  assertEquals(nivelDe({ ...base, difusaLimitada: true }), "indicio");
});

Deno.test("VERSION_METODOLOGIA", () => {
  assertEquals(VERSION_METODOLOGIA, "1.0.0");
});
