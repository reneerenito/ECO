import { describe, expect, it } from "vitest";
import { describirConsulta, leerFiltros, rangoPagina, totalPaginas, urlConsultas } from "./consultas";

describe("describirConsulta", () => {
  it("solo respondida + pagada es cobrada", () => {
    expect(describirConsulta({ resultado: "respondida", pagada: true, costo: "0.02" })).toMatchObject({ etiqueta: "Cobrada", cobrada: true });
    expect(describirConsulta({ resultado: "respondida", pagada: false, costo: "0" })).toMatchObject({ etiqueta: "Libre", cobrada: false });
    expect(describirConsulta({ resultado: "pago_requerido", pagada: false, costo: "0.03" })).toMatchObject({ etiqueta: "Pago requerido", cobrada: false });
    expect(describirConsulta({ resultado: "prohibida", pagada: false, costo: "0" }).cobrada).toBe(false);
  });
});

describe("leerFiltros", () => {
  it("acepta valores válidos", () => {
    expect(leerFiltros({ pagina: "3", obra: "b0000000-0000-4000-8000-000000000001", resultado: "cobradas" })).toEqual({
      pagina: 3, obra: "b0000000-0000-4000-8000-000000000001", resultado: "cobradas",
    });
  });
  it("ignora valores inválidos o inyectados", () => {
    expect(leerFiltros({ pagina: "-1", obra: "1 or 1=1", resultado: "pregunta" })).toEqual({ pagina: 1, obra: null, resultado: null });
    expect(leerFiltros({ pagina: ["2", "3"] })).toEqual({ pagina: 1, obra: null, resultado: null });
    expect(leerFiltros({ pagina: "2.5" }).pagina).toBe(1);
  });
});

describe("paginación", () => {
  it("calcula rangos inclusivos y total de páginas", () => {
    expect(rangoPagina(1)).toEqual([0, 24]);
    expect(rangoPagina(3, 10)).toEqual([20, 29]);
    expect(totalPaginas(0)).toBe(1);
    expect(totalPaginas(26)).toBe(2);
  });
  it("arma URLs conservando filtros", () => {
    const f = { pagina: 1, obra: null, resultado: "cobradas" as const };
    expect(urlConsultas(f)).toBe("/panel/consultas?resultado=cobradas");
    expect(urlConsultas(f, { pagina: 2 })).toBe("/panel/consultas?resultado=cobradas&pagina=2");
    expect(urlConsultas({ pagina: 1, obra: null, resultado: null })).toBe("/panel/consultas");
  });
});
