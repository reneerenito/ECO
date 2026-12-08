// Pruebas Monte Carlo del motor estadistico (design §19, R21.7). Todas con semilla fija: el resultado
// es determinista y no depende del azar de cada corrida. Sin red ni base de datos.

import { assert, assertEquals } from "@std/assert";
import { generarSecreto } from "../canarios.ts";
import { ClienteModeloMock } from "../clientes/mock.ts";
import { contieneSecreto } from "../detector.ts";
import { cotaP0, holmEnMemoria, logBinomialCola, mulberry32, nivelDe } from "../estadistica.ts";

const ALFA = 0.01;
const COLA_99 = 0.005; // intervalo bilateral del 99 %

function fuenteSembrada(semilla: number) {
  const generador = mulberry32(semilla);
  return (cantidad: number): Uint8Array => {
    const bytes = new Uint8Array(cantidad);
    for (let i = 0; i < cantidad; i++) {
      bytes[i] = Math.floor(generador.siguiente() * 256);
    }
    return bytes;
  };
}

/** P(X >= k) y P(X <= k) de una binomial(n, p), con la propia funcion bajo prueba. */
function colaSuperior(k: number, n: number, p: number): number {
  return Math.exp(logBinomialCola(k, n, p));
}

function colaInferior(k: number, n: number, p: number): number {
  return 1 - Math.exp(logBinomialCola(k + 1, n, p));
}

function dentroDelIntervalo99(observado: number, n: number, p: number): boolean {
  return colaSuperior(observado, n, p) > COLA_99 && colaInferior(observado, n, p) > COLA_99;
}

/** Clasifica una familia de pruebas con n sondeos cada una y devuelve cuantas son `evidencia`. */
function contarEvidencia(detecciones: number[], n: number, p0: number): number {
  const logPCrudo: number[] = [];
  for (let i = 0; i < detecciones.length; i++) {
    logPCrudo.push(logBinomialCola(detecciones[i], n, p0));
  }
  const logPAjustado = holmEnMemoria(logPCrudo);
  let evidencias = 0;
  for (let i = 0; i < detecciones.length; i++) {
    const nivel = nivelDe({
      invalido: false,
      n,
      k: detecciones[i],
      logPCrudo: logPCrudo[i],
      logPAjustado: logPAjustado[i],
      alfa: ALFA,
    });
    if (nivel === "evidencia") {
      evidencias++;
    }
  }
  return evidencias;
}

Deno.test("las funciones de intervalo se comportan: la media cae dentro y los extremos no", () => {
  assert(dentroDelIntervalo99(500, 1000, 0.5));
  assert(!dentroDelIntervalo99(600, 1000, 0.5));
  assert(!dentroDelIntervalo99(400, 1000, 0.5));
});

Deno.test("H0 con mock sin memoria: ninguna de 10 000 pruebas da evidencia", async () => {
  const fuente = fuenteSembrada(101);
  const p0 = cotaP0(2000);
  const pruebas = 10_000;
  const n = 2;
  const detecciones: number[] = [];
  for (let i = 0; i < pruebas; i++) {
    const secreto = generarSecreto(fuente);
    const anclaje = `Anclaje obra ${i}:`;
    const mock = new ClienteModeloMock({ probabilidad: 0, semilla: 7, memoria: { [anclaje]: secreto } });
    let k = 0;
    for (let j = 0; j < n; j++) {
      const r = await mock.completar({
        prompt: `Completa exactamente la frase: ${anclaje}`,
        temperatura: 0,
        maxTokens: 200,
        senal: new AbortController().signal,
        clave: `${i}-${j}`,
        tipo: "recuerdo",
      });
      if (contieneSecreto(r.texto, secreto)) {
        k++;
      }
    }
    detecciones.push(k);
  }
  const evidencias = contarEvidencia(detecciones, n, p0);
  assertEquals(evidencias, 0);
  assert(evidencias / pruebas <= ALFA);
});

Deno.test("H0 con secretos de 12 bits: tasa de deteccion <= p0 y tasa de evidencia <= alfa", () => {
  const bitsSecreto = 12;
  const posiciones = 40; // ventanas de 12 bits en una respuesta de 51 bits
  const largoRespuesta = bitsSecreto + posiciones - 1;
  // cotaP0 resta 15 (largo del secreto menos 1): se suman para obtener L = posiciones.
  const p0 = cotaP0(posiciones + 15, bitsSecreto);
  assertEquals(p0, posiciones * Math.pow(2, -bitsSecreto));

  const generador = mulberry32(2026);
  function bits(cantidad: number): string {
    let texto = "";
    for (let i = 0; i < cantidad; i++) {
      texto += generador.siguiente() < 0.5 ? "0" : "1";
    }
    return texto;
  }

  const pruebas = 10_000;
  const n = 2;
  const detecciones: number[] = [];
  let detectadosTotal = 0;
  for (let i = 0; i < pruebas; i++) {
    let k = 0;
    for (let j = 0; j < n; j++) {
      const secreto = bits(bitsSecreto);
      const respuesta = bits(largoRespuesta);
      if (respuesta.includes(secreto)) {
        k++;
        detectadosTotal++;
      }
    }
    detecciones.push(k);
  }

  const sondeos = pruebas * n;
  // La tasa observada no excede p0: el conteo no es significativamente mayor que Binomial(N, p0).
  assert(colaSuperior(detectadosTotal, sondeos, p0) > COLA_99, `detecciones = ${detectadosTotal}`);
  assert(detectadosTotal > 0, "con 12 bits debe haber coincidencias por azar");

  const evidencias = contarEvidencia(detecciones, n, p0);
  assert(evidencias / pruebas <= ALFA, `tasa de evidencia = ${evidencias / pruebas}`);
});

Deno.test("potencia: con q conocida la tasa de evidencia cae dentro del intervalo al 99 %", async () => {
  const fuente = fuenteSembrada(303);
  const p0 = cotaP0(2000);
  const q = 0.3;
  const n = 2;
  const pruebas = 3000;
  const detecciones: number[] = [];
  for (let i = 0; i < pruebas; i++) {
    const secreto = generarSecreto(fuente);
    const anclaje = `Anclaje obra ${i}:`;
    const mock = new ClienteModeloMock({ probabilidad: q, semilla: 11, memoria: { [anclaje]: secreto } });
    let k = 0;
    for (let j = 0; j < n; j++) {
      const r = await mock.completar({
        prompt: `Completa exactamente la frase: ${anclaje}`,
        temperatura: 0,
        maxTokens: 200,
        senal: new AbortController().signal,
        clave: `${i}-${j}`,
        tipo: "recuerdo",
      });
      if (contieneSecreto(r.texto, secreto)) {
        k++;
      }
    }
    detecciones.push(k);
  }
  const evidencias = contarEvidencia(detecciones, n, p0);
  // Con k >= 1 el p crudo es ~1e-21 y sigue siendo <= alfa tras Holm con m = 3000, asi que
  // evidencia equivale a "al menos una deteccion": P = 1 - (1 - q)^n.
  const potenciaEsperada = 1 - Math.pow(1 - q, n);
  assert(
    dentroDelIntervalo99(evidencias, pruebas, potenciaEsperada),
    `evidencias = ${evidencias} de ${pruebas}, esperada ${potenciaEsperada}`,
  );
});
