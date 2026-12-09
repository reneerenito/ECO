import { describe, expect, it } from "vitest";
import { esRutaDeAcceso, esRutaProtegida, rutaSegura } from "./rutas";

describe("rutaSegura (evita redirecciones abiertas)", () => {
  it("acepta rutas internas y conserva la consulta", () => {
    expect(rutaSegura("/panel/obras")).toBe("/panel/obras");
    expect(rutaSegura("/panel/consultas?pagina=2")).toBe("/panel/consultas?pagina=2");
  });

  it.each([
    ["vacío", ""],
    ["null", null],
    ["undefined", undefined],
    ["URL absoluta", "https://malicioso.example/panel"],
    ["protocolo relativo", "//malicioso.example"],
    ["barra invertida", "/\\malicioso.example"],
    ["javascript:", "javascript:alert(1)"],
    ["sin barra inicial", "panel"],
    ["caracter de control", "/panel\n//malicioso.example"],
  ])("rechaza %s y usa /panel", (_caso, valor) => {
    expect(rutaSegura(valor)).toBe("/panel");
  });

  it("respeta el destino por defecto que se le pase", () => {
    expect(rutaSegura("https://x.example", "/ingresar")).toBe("/ingresar");
  });
});

describe("clasificación de rutas", () => {
  it("protege /panel y todo lo que cuelga de él", () => {
    expect(esRutaProtegida("/panel")).toBe(true);
    expect(esRutaProtegida("/panel/obras")).toBe(true);
    expect(esRutaProtegida("/panelito")).toBe(false);
    expect(esRutaProtegida("/")).toBe(false);
    expect(esRutaProtegida("/ingresar")).toBe(false);
  });

  it("reconoce las páginas de acceso", () => {
    expect(esRutaDeAcceso("/ingresar")).toBe(true);
    expect(esRutaDeAcceso("/registro")).toBe(true);
    expect(esRutaDeAcceso("/panel")).toBe(false);
  });
});
