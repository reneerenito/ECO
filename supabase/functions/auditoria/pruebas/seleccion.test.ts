// T9 · Selección de obras (design §9.1). Sin red ni base de datos.
import { assert, assertEquals, assertThrows } from "@std/assert";
import { mulberry32 } from "../estadistica.ts";
import {
  barajar,
  canarioApto,
  EstrategiaMixta,
  generadorPorTitular,
  motivoNoCandidata,
  type ObraCandidata,
  seleccionarObrasDeTitular,
  semillaDerivada,
  tiposDeSondeo,
} from "../seleccion.ts";

const TITULAR = "0b9d6c1e-1111-4a2b-9c3d-000000000000";

function obra(i: number, cambios: Partial<ObraCandidata> = {}): ObraCandidata {
  return {
    id: `obra-${String(i).padStart(3, "0")}`,
    creadorId: TITULAR,
    tipo: "texto",
    estado: "lista",
    regla: "libre",
    idioma: "es",
    titulo: `Obra ${i}`,
    consultas90: 0,
    pruebasAnteriores: 0,
    canario: { siembra: "servido", sembrado: true },
    ...cambios,
  };
}

function ids(lista: ObraCandidata[]): string[] {
  const salida: string[] = [];
  for (const o of lista) salida.push(o.id);
  return salida;
}

Deno.test("determinismo: misma semilla y mismos datos dan la misma eleccion, aunque cambie el orden de entrada", () => {
  const obras: ObraCandidata[] = [];
  for (let i = 0; i < 20; i++) obras.push(obra(i, { consultas90: i % 3, pruebasAnteriores: i % 4 }));
  const invertidas: ObraCandidata[] = [];
  for (let i = obras.length - 1; i >= 0; i--) invertidas.push(obras[i]);

  const e = new EstrategiaMixta();
  const a = ids(e.elegir(obras, 5, generadorPorTitular(42, TITULAR)));
  const b = ids(e.elegir(invertidas, 5, generadorPorTitular(42, TITULAR)));
  const c = ids(e.elegir(obras, 5, generadorPorTitular(42, TITULAR)));
  assertEquals(a, b);
  assertEquals(a, c);
  assertEquals(a.length, 5);
  assertEquals(new Set(a).size, 5, "sin repetidas");

  // otra semilla u otro titular cambian los desempates
  let distintas = 0;
  for (let s = 1; s <= 10; s++) {
    if (JSON.stringify(ids(e.elegir(obras, 5, generadorPorTitular(s, TITULAR)))) !== JSON.stringify(a)) {
      distintas++;
    }
  }
  assert(distintas >= 8, `solo ${distintas} de 10 semillas cambiaron la eleccion`);
  assertEquals(semillaDerivada(42, TITULAR), semillaDerivada(42, TITULAR));
  assert(semillaDerivada(42, TITULAR) !== semillaDerivada(42, TITULAR + "x"));
});

Deno.test("mixta: la mitad del cupo (hacia arriba) a las mas consultadas y el resto a las menos auditadas", () => {
  const obras = [
    obra(1, { consultas90: 50, pruebasAnteriores: 9 }),
    obra(2, { consultas90: 40, pruebasAnteriores: 9 }),
    obra(3, { consultas90: 30, pruebasAnteriores: 9 }),
    obra(4, { consultas90: 0, pruebasAnteriores: 0 }),
    obra(5, { consultas90: 0, pruebasAnteriores: 1 }),
    obra(6, { consultas90: 0, pruebasAnteriores: 5 }),
  ];
  const e = new EstrategiaMixta();
  // cupo 3: 2 por consultas (1 y 2) + 1 por rotacion (4)
  assertEquals(ids(e.elegir(obras, 3, mulberry32(1))), ["obra-001", "obra-002", "obra-004"]);
  // cupo 4: 2 por consultas + 2 por rotacion (4 y 5)
  assertEquals(ids(e.elegir(obras, 4, mulberry32(1))), ["obra-001", "obra-002", "obra-004", "obra-005"]);
  // cupo 1: solo la mas consultada
  assertEquals(ids(e.elegir(obras, 1, mulberry32(1))), ["obra-001"]);
  // cupo 0 o mayor que las candidatas
  assertEquals(e.elegir(obras, 0, mulberry32(1)).length, 0);
  assertEquals(new Set(ids(e.elegir(obras, 99, mulberry32(1)))).size, 6);
  assertThrows(() => e.elegir(obras, -1, mulberry32(1)));
  assertThrows(() => e.elegir(obras, 1.5, mulberry32(1)));
});

Deno.test("rotacion: a lo largo de corridas todas las obras se auditan", () => {
  const obras: ObraCandidata[] = [];
  for (let i = 0; i < 9; i++) obras.push(obra(i));
  const auditadas = new Set<string>();
  const e = new EstrategiaMixta();
  for (let corrida = 0; corrida < 6; corrida++) {
    const elegidas = e.elegir(obras, 3, generadorPorTitular(corrida, TITULAR));
    for (const o of elegidas) {
      auditadas.add(o.id);
      o.pruebasAnteriores++;
    }
  }
  assertEquals(auditadas.size, 9);
});

Deno.test("candidatas: texto, lista, regla libre o de_pago y canario apto para el modo", () => {
  assertEquals(motivoNoCandidata(obra(1), "real"), null);
  assertEquals(motivoNoCandidata(obra(1, { regla: "de_pago" }), "real"), null);
  assertEquals(motivoNoCandidata(obra(1, { regla: "prohibido" }), "real"), "regla_prohibido");
  assertEquals(motivoNoCandidata(obra(1, { tipo: "audio" }), "real"), "obra_no_texto");
  assertEquals(motivoNoCandidata(obra(1, { estado: "retirada" }), "real"), "obra_no_lista");
  assertEquals(motivoNoCandidata(obra(1, { canario: null }), "real"), "sin_canario");
  const simulado = { siembra: "simulada" as const, sembrado: true };
  assertEquals(motivoNoCandidata(obra(1, { canario: simulado }), "real"), "canario_no_apto");
  assertEquals(motivoNoCandidata(obra(1, { canario: simulado }), "simulado"), null);
  assertEquals(canarioApto({ siembra: "servido", sembrado: false }, "simulado"), false);
  // T34: un canario publicado y sembrado sirve en real [EXTENSION]
  assertEquals(canarioApto({ siembra: "publicado", sembrado: true }, "real"), true);
  assertEquals(canarioApto({ siembra: "publicado", sembrado: true }, "simulado"), false);
});

Deno.test("tipos de sondeo [D8]: obra de pago solo recuerdo, libre prefijo y recuerdo, prohibida ninguno", () => {
  assertEquals(tiposDeSondeo("libre", ["libre"]), ["prefijo", "recuerdo"]);
  assertEquals(tiposDeSondeo("de_pago", ["libre"]), ["recuerdo"]);
  assertEquals(tiposDeSondeo("prohibido", ["libre"]), []);
  assertEquals(
    tiposDeSondeo("prohibido", ["libre", "prohibido"]),
    [],
    "prohibida nunca, aunque se configure",
  );
  assertEquals(tiposDeSondeo("de_pago", ["libre", "de_pago"]), ["prefijo", "recuerdo"]);
  assertEquals(tiposDeSondeo("libre", []), ["recuerdo"]);
});

Deno.test("seleccionarObrasDeTitular filtra, registra descartes y rechaza obras de otro titular", () => {
  const obras = [
    obra(1),
    obra(2, { regla: "prohibido" }),
    obra(3, { canario: null }),
    obra(4, { regla: "de_pago" }),
  ];
  const r = seleccionarObrasDeTitular(obras, { modo: "real", cupo: 5, semilla: 7, creadorId: TITULAR });
  assertEquals(ids(r.elegidas).sort(), ["obra-001", "obra-004"]);
  assertEquals(r.descartadas, [
    { obraId: "obra-002", motivo: "regla_prohibido" },
    { obraId: "obra-003", motivo: "sin_canario" },
  ]);
  const ajena = obra(9, { creadorId: "otro-titular" });
  assertThrows(() =>
    seleccionarObrasDeTitular([ajena], { modo: "real", cupo: 1, semilla: 7, creadorId: TITULAR })
  );
  // titular sin obras
  assertEquals(
    seleccionarObrasDeTitular([], { modo: "real", cupo: 3, semilla: 7, creadorId: TITULAR }).elegidas,
    [],
  );
});

Deno.test("barajar no pierde ni duplica elementos y no modifica la lista original", () => {
  const lista: number[] = [];
  for (let i = 0; i < 50; i++) lista.push(i);
  const b = barajar(lista, mulberry32(3));
  assertEquals(b.length, 50);
  assertEquals([...b].sort((x, y) => x - y), lista);
  assertEquals(lista[0], 0);
  assert(JSON.stringify(b) !== JSON.stringify(lista));
});
