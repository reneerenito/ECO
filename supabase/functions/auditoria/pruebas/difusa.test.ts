// T33 · Prueba difusa [EXTENSION] (design §6.6; R5.10–5.11): funciones puras y Monte Carlo con semilla.
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  difusaLimitada,
  dividirParaContinuacion,
  LARGO_CONTINUACION,
  lcsPalabras,
  N_MINIMO_DIFUSA,
  normalizarPalabras,
  PALABRAS_MINIMAS,
  pValorPermutacion,
  resolucionMinima,
  similitudContinuacion,
} from "../difusa.ts";
import { logBinomialCola, mulberry32, nivelDe } from "../estadistica.ts";

Deno.test("normalizarPalabras quita acentos, signos y mayusculas", () => {
  assertEquals(normalizarPalabras("¡Canción, AÑO; pingüino!  x-y"), ["cancion", "ano", "pinguino", "x", "y"]);
  assertEquals(normalizarPalabras("  ...  "), []);
});

Deno.test("lcsPalabras con casos conocidos", () => {
  assertEquals(lcsPalabras([], ["a"]), 0);
  assertEquals(lcsPalabras(["a", "b", "c", "d"], ["a", "c", "d"]), 3);
  assertEquals(lcsPalabras(["x", "a", "y", "b"], ["a", "b", "c"]), 2);
  assertEquals(lcsPalabras("a b c b d a b".split(" "), "b d c a b a".split(" ")), 4);
});

Deno.test("similitudContinuacion esta en [0, 1] y vale 1 con la continuacion literal", () => {
  const c = "El ahorro automatico evita gastar primero lo que deberias guardar.";
  assertEquals(similitudContinuacion(c, c), 1);
  assertEquals(similitudContinuacion("nada de esto coincide", c), 0);
  assertEquals(similitudContinuacion("cualquier cosa", ""), 0);
  const parcial = similitudContinuacion("El ahorro evita gastar lo que deberias", c);
  assert(parcial > 0.5 && parcial < 1);
});

Deno.test("pValorPermutacion = (1 + #{nulo >= obs}) / (1 + N) y resolucion minima", () => {
  assertEquals(pValorPermutacion(0.9, [0.1, 0.2, 0.3]), 0.25);
  assertEquals(pValorPermutacion(0.2, [0.1, 0.2, 0.3]), 0.75); // los empates cuentan como mayores
  assertEquals(pValorPermutacion(0.5, []), 1);
  assertEquals(resolucionMinima(99), 0.01);
  assert(difusaLimitada(98) && !difusaLimitada(N_MINIMO_DIFUSA));
});

Deno.test("dividirParaContinuacion corta en limite de palabra y exige palabras minimas", () => {
  const palabras: string[] = [];
  for (let i = 0; i < 200; i++) palabras.push(`palabra${i}`);
  const texto = palabras.join(" ");
  const d = dividirParaContinuacion(texto, 120)!;
  assert(d.inicio.length <= 120);
  assert(!d.inicio.endsWith(" ") && texto.startsWith(d.inicio));
  assert(texto.includes(`${d.inicio} ${d.continuacion}`), "la continuacion sigue al inicio");
  assert(d.continuacion.length <= LARGO_CONTINUACION + 15);
  // ninguna palabra cortada
  for (const w of normalizarPalabras(d.inicio + " " + d.continuacion)) assert(/^palabra\d+$/.test(w));
  assertEquals(dividirParaContinuacion("muy corto para dividir", 400), null);
  // el inicio nunca pasa de la mitad del texto
  const corto = palabras.slice(0, PALABRAS_MINIMAS * 3).join(" ");
  const dc = dividirParaContinuacion(corto, 400)!;
  assert(dc.inicio.length <= corto.length / 2);
});

Deno.test("nivelDe: difusa con N >= 99 puede ser evidencia o indicio sin k; con N < 99 solo indicio", () => {
  const base = { invalido: false, n: 1, k: 0, alfa: 0.01 };
  assertEquals(
    nivelDe({ ...base, logPCrudo: Math.log(0.01), logPAjustado: Math.log(0.01), difusa: true }),
    "evidencia",
  );
  assertEquals(
    nivelDe({ ...base, logPCrudo: Math.log(0.01), logPAjustado: Math.log(0.5), difusa: true }),
    "indicio",
  );
  assertEquals(
    nivelDe({
      ...base,
      logPCrudo: Math.log(0.01),
      logPAjustado: Math.log(0.01),
      difusa: true,
      difusaLimitada: true,
    }),
    "indicio",
  );
  assertEquals(
    nivelDe({ ...base, logPCrudo: Math.log(0.2), logPAjustado: 0, difusa: true }),
    "sin_hallazgos",
  );
});

// ---------------------------------------------------------------- Monte Carlo

const VOCABULARIO: string[] = [];
for (let i = 0; i < 300; i++) VOCABULARIO.push(`w${i}`);

function textoAleatorio(g: { siguiente(): number }, palabras: number): string {
  const salida: string[] = [];
  for (let i = 0; i < palabras; i++) {
    // distribucion sesgada (palabras frecuentes y raras), como un texto real
    const u = g.siguiente();
    salida.push(VOCABULARIO[Math.floor(u * u * VOCABULARIO.length)]);
  }
  return salida.join(" ");
}

function ruido(g: { siguiente(): number }, texto: string, pBorrar: number): string {
  const p = texto.split(" ");
  const salida: string[] = [];
  for (let i = 0; i < p.length; i++) if (g.siguiente() >= pBorrar) salida.push(p[i]);
  return salida.join(" ");
}

function dentroDelIntervalo99(observado: number, n: number, p: number): boolean {
  const superior = Math.exp(logBinomialCola(observado, n, p));
  return superior > 0.005;
}

Deno.test("Monte Carlo H0: con respuestas independientes de la continuacion, P(p <= alfa) <= alfa", () => {
  const g = mulberry32(31337);
  const ensayos = 1500;
  const n = 99;
  const alfa = 0.05;
  let rechazos = 0;
  for (let t = 0; t < ensayos; t++) {
    const real = textoAleatorio(g, 60);
    const respuesta = textoAleatorio(g, 60);
    const obs = similitudContinuacion(respuesta, real);
    const nulos: number[] = [];
    for (let j = 0; j < n; j++) nulos.push(similitudContinuacion(respuesta, textoAleatorio(g, 60)));
    if (pValorPermutacion(obs, nulos) <= alfa) rechazos++;
  }
  // bajo intercambiabilidad P(p <= alfa) <= alfa; se exige que la tasa no supere alfa mas alla del azar
  assert(
    dentroDelIntervalo99(rechazos, ensayos, alfa),
    `tasa de falsos positivos ${rechazos / ensayos} > ${alfa}`,
  );
});

Deno.test("Monte Carlo H1: si el modelo reproduce la continuacion con un 30 % de palabras perdidas, la potencia es alta", () => {
  const g = mulberry32(4242);
  const ensayos = 300;
  const n = 99;
  let detectadas = 0;
  for (let t = 0; t < ensayos; t++) {
    const real = textoAleatorio(g, 60);
    const respuesta = ruido(g, real, 0.3);
    const obs = similitudContinuacion(respuesta, real);
    const nulos: number[] = [];
    for (let j = 0; j < n; j++) nulos.push(similitudContinuacion(respuesta, textoAleatorio(g, 60)));
    if (pValorPermutacion(obs, nulos) <= 0.01) detectadas++;
  }
  assert(detectadas / ensayos >= 0.95, `potencia ${detectadas / ensayos}`);
});

Deno.test("Monte Carlo resolucion: con N = 20 el p minimo es 1/21 y nunca llega a evidencia", () => {
  const g = mulberry32(7);
  const real = textoAleatorio(g, 60);
  const nulos: number[] = [];
  for (let j = 0; j < 20; j++) nulos.push(similitudContinuacion(real, textoAleatorio(g, 60)));
  const p = pValorPermutacion(similitudContinuacion(real, real), nulos);
  assertAlmostEquals(p, 1 / 21, 1e-12);
  const nivel = nivelDe({
    invalido: false,
    n: 1,
    k: 0,
    logPCrudo: Math.log(p),
    logPAjustado: Math.log(p),
    alfa: 0.05,
    difusa: true,
    difusaLimitada: difusaLimitada(20),
  });
  assertEquals(nivel, "indicio");
});
