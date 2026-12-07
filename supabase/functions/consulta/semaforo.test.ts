// Pruebas unitarias del semáforo:  deno test supabase/functions/consulta/
import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import { aplicarSemaforo, type FragmentoBuscado } from "./semaforo.ts";

const ANA = "a0000000-0000-4000-8000-000000000001";
const frag = (id: number, obra: string, regla: FragmentoBuscado["regla"], precio = 0): FragmentoBuscado => ({
  fragmento_id: id,
  obra_id: obra,
  creador_id: ANA,
  autor: "Ana Morales",
  titulo: `Obra ${obra}`,
  url_origen: null,
  contenido: `texto ${id}`,
  regla,
  precio_por_consulta: String(precio), // así llega numeric desde Postgres
  similitud: null,
  puntaje: 1 / id,
});

const SIN_PAGO = { aceptar_pago: false, precio_maximo: null };

Deno.test("solo obras libres: 200, costo 0 y una fila por obra", () => {
  const d = aplicarSemaforo([frag(1, "L1", "libre"), frag(2, "L1", "libre"), frag(3, "L2", "libre")], SIN_PAGO);
  assert(d.tipo === "respondida");
  assertEquals(d.costo_total, 0);
  assertEquals(d.fragmentos.length, 3);
  assertEquals(d.filas.map((f) => [f.obra_id, f.fragmento_id, f.resultado, f.costo, f.pagada]), [
    ["L1", 1, "respondida", 0, false],
    ["L2", 3, "respondida", 0, false],
  ]);
  assertEquals(d.fragmentos[0].atribucion, "Con aporte de Ana Morales");
});

Deno.test("hay de pago sin aceptar: 402 con libres incluidos y precio por obra", () => {
  const d = aplicarSemaforo(
    [frag(1, "P1", "de_pago", 0.02), frag(2, "P1", "de_pago", 0.02), frag(3, "L1", "libre"), frag(4, "P2", "de_pago", 0.05)],
    SIN_PAGO,
  );
  assert(d.tipo === "pago_requerido");
  assertEquals(d.precio, 0.07); // P1 se cobra una vez aunque traiga 2 fragmentos
  assertEquals(d.obras_de_pago.map((o) => o.obra_id), ["P1", "P2"]);
  assertEquals(d.fragmentos_libres.map((f) => f.fragmento_id), [3]);
  assertEquals(d.filas.map((f) => [f.obra_id, f.resultado, f.costo, f.pagada]), [
    ["L1", "respondida", 0, false],
    ["P1", "pago_requerido", 0.02, false],
    ["P2", "pago_requerido", 0.05, false],
  ]);
});

Deno.test("acepta pagar sin precio_maximo: sigue en 402", () => {
  const d = aplicarSemaforo([frag(1, "P1", "de_pago", 0.02)], { aceptar_pago: true, precio_maximo: null });
  assertEquals(d.tipo, "pago_requerido");
});

Deno.test("precio_maximo menor al precio: sigue en 402", () => {
  const d = aplicarSemaforo([frag(1, "P1", "de_pago", 0.02), frag(2, "P2", "de_pago", 0.02)], {
    aceptar_pago: true,
    precio_maximo: 0.03,
  });
  assertEquals(d.tipo, "pago_requerido");
});

Deno.test("acepta pagar con precio_maximo suficiente: 200 y cobro marcado como pagado", () => {
  const d = aplicarSemaforo([frag(1, "P1", "de_pago", 0.02), frag(2, "L1", "libre")], {
    aceptar_pago: true,
    precio_maximo: 0.02,
  });
  assert(d.tipo === "respondida");
  assertEquals(d.costo_total, 0.02);
  assertEquals(d.fragmentos.map((f) => f.fragmento_id), [1, 2]); // se respeta el orden de relevancia
  assertEquals(d.filas.map((f) => [f.obra_id, f.resultado, f.costo, f.pagada]), [
    ["L1", "respondida", 0, false],
    ["P1", "respondida", 0.02, true],
  ]);
});

Deno.test("sumas sin error de punto flotante (0.1 + 0.2)", () => {
  const d = aplicarSemaforo([frag(1, "P1", "de_pago", 0.1), frag(2, "P2", "de_pago", 0.2)], SIN_PAGO);
  assert(d.tipo === "pago_requerido");
  assertEquals(d.precio, 0.3);
});

Deno.test("sin resultados: 200 vacío y una fila sin obra para el límite de uso", () => {
  const d = aplicarSemaforo([], SIN_PAGO);
  assert(d.tipo === "respondida");
  assertEquals(d.fragmentos, []);
  assertEquals(d.filas, [{ obra_id: null, fragmento_id: null, resultado: "respondida", costo: 0, pagada: false }]);
});

Deno.test("un fragmento prohibido nunca se entrega aunque llegara", () => {
  const d = aplicarSemaforo([frag(1, "X1", "prohibido"), frag(2, "L1", "libre")], SIN_PAGO);
  assert(d.tipo === "respondida");
  assertEquals(d.fragmentos.map((f) => f.obra_id), ["L1"]);
});

// --- Umbral de similitud (fase 2) ---
import { filtrarRelevantes } from "./semaforo.ts";

const conSimilitud = (id: number, s: number | null) => ({ ...frag(id, `O${id}`, "libre"), similitud: s });

Deno.test("umbral: con embedding se quedan solo los que pasan el mínimo", () => {
  const r = filtrarRelevantes([conSimilitud(1, 0.91), conSimilitud(2, 0.8), conSimilitud(3, 0.79)], 0.8, true);
  assertEquals(r.map((f) => f.fragmento_id), [1, 2]);
});

Deno.test("umbral: con embedding se descarta lo que solo coincidió por una palabra (similitud null)", () => {
  const r = filtrarRelevantes([conSimilitud(1, 0.9), conSimilitud(2, null)], 0.8, true);
  assertEquals(r.map((f) => f.fragmento_id), [1]);
});

Deno.test("umbral: sin embedding no se filtra (búsqueda solo por texto)", () => {
  const r = filtrarRelevantes([conSimilitud(1, null), conSimilitud(2, null)], 0.8, false);
  assertEquals(r.length, 2);
});

Deno.test("la respuesta expone la similitud redondeada", () => {
  const d = aplicarSemaforo([conSimilitud(1, 0.876543)], SIN_PAGO);
  assert(d.tipo === "respondida");
  assertEquals(d.fragmentos[0].similitud, 0.8765);
});

Deno.test("umbral: el margen relativo corta lo que queda lejos del mejor (datos reales del 6 dic)", () => {
  // "¿Cuántos meses debe tener un fondo de emergencia?"
  const r = filtrarRelevantes(
    [conSimilitud(1, 0.9326), conSimilitud(2, 0.9146), conSimilitud(3, 0.8746), conSimilitud(4, 0.8503)],
    0.86, true, 0.04,
  );
  assertEquals(r.map((f) => f.fragmento_id), [1, 2]);
});

Deno.test("umbral: pregunta sin relación (chiles en nogada) no deja nada", () => {
  const r = filtrarRelevantes([conSimilitud(1, 0.8311), conSimilitud(2, 0.831)], 0.86, true, 0.04);
  assertEquals(r, []);
});
