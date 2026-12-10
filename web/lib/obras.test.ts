import { describe, expect, it } from "vitest";
import { accionDeEstado, esUuid, obraAtascada, leerPrecio, precioSegunRegla, transicionPermitida, validarCambiosObra } from "./obras";

const base = { titulo: "Fondo de emergencia", regla: "de_pago", precio: "0.02", tema: "finanzas", idioma: "es" };

describe("leerPrecio", () => {
  it.each([
    ["0.02", 0.02],
    ["0,02", 0.02],
    [" 1 ", 1],
    ["0", 0],
    ["999999.9999", 999999.9999],
  ])("acepta %s", (texto, esperado) => expect(leerPrecio(texto)).toBe(esperado));

  it.each(["", "abc", "-1", "0.00001", "1e3", "1000000", "1.2.3"])("rechaza %s", (texto) => {
    expect(leerPrecio(texto)).toBeNull();
  });
});

describe("precioSegunRegla (igual que /obras de P1)", () => {
  it("de pago exige precio > 0", () => {
    expect(precioSegunRegla("de_pago", "0")).toEqual({ ok: false, error: expect.stringMatching(/mayor que 0/) });
    expect(precioSegunRegla("de_pago", "0.03")).toEqual({ ok: true, precio: 0.03 });
  });

  it("libre y prohibida guardan precio 0 aunque se escriba otro", () => {
    expect(precioSegunRegla("libre", "5")).toEqual({ ok: true, precio: 0 });
    expect(precioSegunRegla("prohibido", "basura")).toEqual({ ok: true, precio: 0 });
  });
});

describe("validarCambiosObra", () => {
  it("normaliza una entrada válida", () => {
    const r = validarCambiosObra({ ...base, titulo: "  Fondo  ", tema: " ", idioma: "" });
    expect(r).toEqual({
      ok: true,
      valor: { titulo: "Fondo", regla: "de_pago", precio_por_consulta: 0.02, tema: null, idioma: "es" },
    });
  });

  it("reporta cada error", () => {
    const r = validarCambiosObra({ titulo: "", regla: "gratis", precio: "", tema: "x".repeat(101), idioma: "español" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errores).sort()).toEqual(["idioma", "regla", "tema", "titulo"]);
  });

  it("de pago sin precio da error en precio", () => {
    const r = validarCambiosObra({ ...base, precio: "0" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.precio).toMatch(/mayor que 0/);
  });
});

describe("transiciones de estado (trigger obras_transiciones_estado)", () => {
  it("solo lista <-> retirada", () => {
    expect(transicionPermitida("lista", "retirada")).toBe(true);
    expect(transicionPermitida("retirada", "lista")).toBe(true);
    expect(transicionPermitida("error", "lista")).toBe(false);
    expect(transicionPermitida("procesando", "lista")).toBe(false);
    expect(transicionPermitida("lista", "procesando")).toBe(false);
    expect(transicionPermitida("lista", "lista")).toBe(false);
  });

  it("ofrece el botón correcto o ninguno", () => {
    expect(accionDeEstado("lista")?.nueva).toBe("retirada");
    expect(accionDeEstado("retirada")?.nueva).toBe("lista");
    expect(accionDeEstado("error")).toBeNull();
    expect(accionDeEstado("procesando")).toBeNull();
  });
});

describe("esUuid", () => {
  it("valida ids", () => {
    expect(esUuid("b0000000-0000-4000-8000-000000000001")).toBe(true);
    expect(esUuid("1; drop table obras")).toBe(false);
    expect(esUuid(null)).toBe(false);
  });
});


describe("obraAtascada", () => {
  const ahora = new Date("2026-12-09T12:00:00Z");
  it("solo cuenta obras en procesando de hace más de 10 minutos (igual que /obras de P1)", () => {
    expect(obraAtascada("procesando", "2026-12-09T11:49:00Z", ahora)).toBe(true);
    expect(obraAtascada("procesando", "2026-12-09T11:52:00Z", ahora)).toBe(false);
    expect(obraAtascada("lista", "2026-12-01T00:00:00Z", ahora)).toBe(false);
    expect(obraAtascada("procesando", "fecha rota", ahora)).toBe(false);
  });
});
