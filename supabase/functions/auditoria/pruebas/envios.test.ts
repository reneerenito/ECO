// T22 · Token de baja y utilidades del correo mensual (sin base de datos).
import { assert, assertEquals } from "@std/assert";
import {
  crearTokenBaja,
  DIAS_VENCE_TOKEN_BAJA,
  esperaSegundos,
  recortarError,
  verificarTokenBaja,
} from "../envios.ts";

const ID = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const OTRO = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const AHORA = 1_800_000_000;

Deno.test("el token se verifica con el mismo secreto y devuelve el titular", async () => {
  const t = await crearTokenBaja(ID, "secreto-uno", AHORA);
  assertEquals(await verificarTokenBaja(t, "secreto-uno", AHORA + 10), ID);
  assert(!t.includes("secreto-uno"));
  assert(!t.includes("@"));
});

Deno.test("el token vence a los 60 dias", async () => {
  const t = await crearTokenBaja(ID, "secreto-uno", AHORA);
  const ultimo = AHORA + DIAS_VENCE_TOKEN_BAJA * 86400;
  assertEquals(await verificarTokenBaja(t, "secreto-uno", ultimo), ID);
  assertEquals(await verificarTokenBaja(t, "secreto-uno", ultimo + 1), null);
});

Deno.test("un token con otro secreto, otro titular, otra fecha o mal formado se rechaza", async () => {
  const t = await crearTokenBaja(ID, "secreto-uno", AHORA);
  assertEquals(await verificarTokenBaja(t, "secreto-dos", AHORA), null);
  const partes = t.split(".");
  assertEquals(await verificarTokenBaja(`${OTRO}.${partes[1]}.${partes[2]}`, "secreto-uno", AHORA), null);
  assertEquals(
    await verificarTokenBaja(`${partes[0]}.${Number(partes[1]) + 86400}.${partes[2]}`, "secreto-uno", AHORA),
    null,
  );
  assertEquals(
    await verificarTokenBaja(`${partes[0]}.${partes[1]}.${"0".repeat(64)}`, "secreto-uno", AHORA),
    null,
  );
  for (const malo of ["", "abc", "a.b", "a.b.c.d", `${ID}.x.${partes[2]}`, `${ID}.${partes[1]}.zz`]) {
    assertEquals(await verificarTokenBaja(malo, "secreto-uno", AHORA), null);
  }
});

Deno.test("la espera crece al doble y tiene tope de 6 horas", () => {
  assertEquals([1, 2, 3, 4].map(esperaSegundos), [900, 1800, 3600, 7200]);
  assertEquals(esperaSegundos(10), 6 * 3600);
});

Deno.test("los errores se recortan a 200 caracteres y no llevan correos", () => {
  const e = recortarError(`fallo al enviar a ana@ejemplo.org ${"x".repeat(400)}`);
  assert(e.length <= 200);
  assert(!e.includes("@"));
  assert(e.includes("[correo]"));
});
