import { assert, assertEquals } from "@std/assert";
import { CAMPOS_PERMITIDOS, filtrarCampos, pareceSensible, registrar } from "../registro.ts";

Deno.test("un campo no permitido se descarta", () => {
  const r = filtrarCampos({ fase: "ejecutar", secreto: "algo", respuesta: "texto", conteo: 3 });
  assertEquals(r, { fase: "ejecutar", conteo: 3 });
});

Deno.test("se descartan secretos y correos, con y sin guiones", () => {
  const r = filtrarCampos({
    estado: "7K3M-Q9XD-2HPA-V4TN",
    tipo_error: "7K3MQ9XD2HPAV4TN",
    proveedor: "ana@example.com",
    idioma: "es",
    fase: "error con 7K3M-Q9XD-2HPA-V4TN dentro",
  });
  assertEquals(r, { idioma: "es" });
});

Deno.test("los UUID pasan y los strings largos se recortan a 100", () => {
  const id = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";
  const r = filtrarCampos({ corrida_id: id, evento: "x".repeat(250) });
  assertEquals(r.corrida_id, id);
  assertEquals((r.evento as string).length, 100);
});

Deno.test("numeros, booleanos y null se conservan; objetos y no finitos se descartan", () => {
  const r = filtrarCampos({
    costo_usd: 0.0123,
    respaldo_idioma: true,
    modelo_id: null,
    latencia_ms: NaN,
    pendientes: Infinity,
    version: { a: 1 },
    reintentos: [1],
  });
  assertEquals(r, { costo_usd: 0.0123, respaldo_idioma: true, modelo_id: null });
});

Deno.test("pareceSensible", () => {
  assert(pareceSensible("AAAA-BBBB-CCCC-DDDD"));
  assert(pareceSensible("a@b.co"));
  assert(!pareceSensible("lote 12 terminado"));
});

Deno.test("registrar escribe una linea JSON con ts, nivel y evento y sin campos ajenos", () => {
  const lineas: string[] = [];
  registrar(
    "info",
    "lote_terminado",
    { corrida_id: "c1", conteo: 4, prompt: "no debe salir", secreto: "7K3MQ9XD2HPAV4TN" },
    (l) => lineas.push(l),
    () => new Date("2026-03-01T10:00:00Z"),
  );
  assertEquals(lineas.length, 1);
  const o = JSON.parse(lineas[0]);
  assertEquals(o, {
    corrida_id: "c1",
    conteo: 4,
    ts: "2026-03-01T10:00:00.000Z",
    nivel: "info",
    evento: "lote_terminado",
  });
  assert(!lineas[0].includes("7K3M"));
});

Deno.test("el ts y el nivel del llamador no se pueden falsificar, y un evento sensible se descarta", () => {
  const lineas: string[] = [];
  registrar(
    "error",
    "ana@example.com",
    { ts: "falso", nivel: "debug" },
    (l) => lineas.push(l),
    () => new Date(0),
  );
  const o = JSON.parse(lineas[0]);
  assertEquals(o.ts, "1970-01-01T00:00:00.000Z");
  assertEquals(o.nivel, "error");
  assertEquals(o.evento, "evento_descartado");
});

Deno.test("la lista permitida es la de design 14", () => {
  assertEquals(CAMPOS_PERMITIDOS.length, 23);
});
