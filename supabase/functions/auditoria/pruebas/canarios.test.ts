import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import {
  ALFABETO_CROCKFORD,
  entropiaBits,
  formatearSecreto,
  type FuenteBytes,
  fuenteCriptografica,
  generarSecreto,
  textoCanario,
} from "../canarios.ts";
import { mulberry32 } from "../estadistica.ts";

function fuenteSembrada(semilla: number): FuenteBytes {
  const generador = mulberry32(semilla);
  return (cantidad) => {
    const bytes = new Uint8Array(cantidad);
    for (let i = 0; i < cantidad; i++) {
      bytes[i] = Math.floor(generador.siguiente() * 256);
    }
    return bytes;
  };
}

Deno.test("el secreto tiene 16 simbolos Crockford y 80 bits", () => {
  const secreto = generarSecreto();
  assertEquals(secreto.length, 16);
  for (const c of secreto) {
    assert(ALFABETO_CROCKFORD.includes(c));
  }
  assertEquals(entropiaBits(secreto), 80);
  assertEquals(ALFABETO_CROCKFORD.length, 32);
});

Deno.test("fuente inyectada: byte & 31 y determinismo", () => {
  const fija: FuenteBytes = (n) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = i + 32; // &31 -> 0..15
    return b;
  };
  assertEquals(generarSecreto(fija), "0123456789ABCDEF");
  assertEquals(generarSecreto(fuenteSembrada(7)), generarSecreto(fuenteSembrada(7)));
  assertNotEquals(generarSecreto(fuenteSembrada(7)), generarSecreto(fuenteSembrada(8)));
  assertThrows(() => generarSecreto(() => new Uint8Array(3)), RangeError);
});

Deno.test("100 000 secretos criptograficos sin repeticion", () => {
  const vistos = new Set<string>();
  for (let i = 0; i < 100_000; i++) {
    vistos.add(generarSecreto(fuenteCriptografica));
  }
  assertEquals(vistos.size, 100_000);
});

function chiCuadrado(fuente: FuenteBytes, secretos: number): number {
  const conteo = new Array(32).fill(0);
  for (let i = 0; i < secretos; i++) {
    const s = generarSecreto(fuente);
    for (const c of s) conteo[ALFABETO_CROCKFORD.indexOf(c)]++;
  }
  const esperado = (secretos * 16) / 32;
  let chi = 0;
  for (let j = 0; j < 32; j++) {
    chi += (conteo[j] - esperado) ** 2 / esperado;
  }
  return chi;
}

Deno.test("chi cuadrado de simbolos (31 gl) con fuente sembrada, sin sesgo", () => {
  // Valor critico p = 0.001 con 31 gl: 61.1. La semilla es fija, asi que el resultado es estable.
  const chi = chiCuadrado(fuenteSembrada(12345), 20_000);
  assert(chi < 61.1, `chi = ${chi}`);
});

Deno.test("chi cuadrado de simbolos con CSPRNG (umbral laxo, falla por azar ~1e-8)", () => {
  // p ~ 1e-8 con 31 gl: ~ 90.
  const chi = chiCuadrado(fuenteCriptografica, 20_000);
  assert(chi < 90, `chi = ${chi}`);
});

Deno.test("formato y texto del canario", () => {
  assertEquals(formatearSecreto("7K3MQ9XD2HPAV4TN"), "7K3M-Q9XD-2HPA-V4TN");
  assertEquals(formatearSecreto("7K3M-Q9XD-2HPA-V4TN"), "7K3M-Q9XD-2HPA-V4TN");
  assertThrows(() => formatearSecreto("CORTO"), RangeError);
  assertThrows(() => formatearSecreto("ILOU0000000000000"), RangeError);
  assertThrows(() => formatearSecreto("ILOUILOUILOUILOU"), RangeError);
  assertEquals(
    textoCanario("Referencia de catalogo ECO de «Mi obra»:", "7K3MQ9XD2HPAV4TN"),
    "Referencia de catalogo ECO de «Mi obra»: 7K3M-Q9XD-2HPA-V4TN",
  );
  assertThrows(() => textoCanario("  ", "7K3MQ9XD2HPAV4TN"), RangeError);
});

Deno.test("entropiaBits rechaza secretos invalidos", () => {
  assertThrows(() => entropiaBits("ABC"), RangeError);
});
