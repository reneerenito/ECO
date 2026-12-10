import { describe, expect, it } from "vitest";
import {
  agruparPorObra,
  formatearP,
  interpretarFalloInforme,
  leerInforme,
  leerMes,
  mesesRecientes,
  nombrePeriodo,
  unirPaginas,
  urlInforme,
  type ResultadoInforme,
} from "./auditoria";

// Respuesta de ejemplo de informe-contrato.md §4 (recortada).
const EJEMPLO = {
  version_contrato: "1.0",
  creador_id: "2f6c1a7e-8d1b-4c55-9a0e-6c1d2b3e4f50",
  periodo: "2026-12",
  modo: "real",
  rotulo: null,
  auditoria_activa: true,
  idioma: "es",
  estado_corrida: "completada",
  modelos_sondeados: ["proveedor_a/modelo-x", "proveedor_b/modelo-y"],
  obras_auditadas: 3,
  detecciones: 0,
  umbral: 0.01,
  alfa: 0.01,
  correccion: "holm",
  controles: { negativos_total: 6, negativos_con_deteccion: 0, positivos_total: 2, positivos_detectados: 2, modelos_invalidos: [] },
  cobertura: { obras_elegibles: 7, obras_auditadas: 3 },
  resultados: [
    { obra_id: "7d0c", titulo: "Título", modelo: "proveedor_a/modelo-x", prueba: "exacta", nivel: "sin_hallazgos", p_crudo: 1, p_ajustado: 1, canario_detectado: false, p_valor: 1 },
  ],
  pagina: { limite: 2, total_resultados: 6, siguiente_cursor: "eyJvIjoi" },
  resumen: "No se encontró evidencia…",
  limites: ["Solo detecta reproducción literal…", "No encontrar nada no prueba que no hayan usado la obra."],
  version_metodologia: "1.2.0",
  generado_en: "2026-12-09T15:04:05Z",
};

describe("leerMes", () => {
  it("acepta AAAA-MM válidos y rechaza lo demás", () => {
    expect(leerMes("2026-12")).toBe("2026-12");
    expect(leerMes("2026-13")).toBeNull();
    expect(leerMes("2026-1")).toBeNull();
    expect(leerMes("2026-12&modo=simulado")).toBeNull();
    expect(leerMes(undefined)).toBeNull();
    expect(leerMes(["2026-12"])).toBeNull();
  });
});

describe("urlInforme", () => {
  it("usa la ruta versionada, nunca pide modo y reenvía el cursor tal cual", () => {
    const url = new URL(urlInforme("http://127.0.0.1:54321/", "abc", { mes: "2026-11", cursor: "x+y/=" }));
    expect(url.pathname).toBe("/functions/v1/informe/v1/abc");
    expect(url.searchParams.get("mes")).toBe("2026-11");
    expect(url.searchParams.get("cursor")).toBe("x+y/=");
    expect(url.searchParams.get("limite")).toBe("200");
    expect(url.searchParams.has("modo")).toBe(false);
  });
});

describe("leerInforme", () => {
  it("lee el ejemplo del contrato", () => {
    const informe = leerInforme(EJEMPLO);
    expect(informe).not.toBeNull();
    expect(informe!.limites).toHaveLength(2);
    expect(informe!.cobertura).toEqual({ obras_elegibles: 7, obras_auditadas: 3 });
    expect(informe!.pagina.siguiente_cursor).toBe("eyJvIjoi");
    expect(informe!.resultados[0].nivel).toBe("sin_hallazgos");
  });

  it("solo copia campos conocidos", () => {
    const informe = leerInforme({ ...EJEMPLO, canario: "SECRETO", resultados: [{ ...EJEMPLO.resultados[0], canario: "X" }] });
    expect(JSON.stringify(informe)).not.toContain("SECRETO");
    expect(Object.keys(informe!.resultados[0])).not.toContain("canario");
  });

  it("acepta el caso de auditoría inactiva (§5)", () => {
    const informe = leerInforme({ ...EJEMPLO, periodo: null, auditoria_activa: false, estado_corrida: null, resultados: [], obras_auditadas: 0 });
    expect(informe!.auditoria_activa).toBe(false);
    expect(informe!.periodo).toBeNull();
  });

  it("rechaza respuestas sin resumen, límites o página", () => {
    expect(leerInforme(null)).toBeNull();
    expect(leerInforme({ ...EJEMPLO, resumen: undefined })).toBeNull();
    expect(leerInforme({ ...EJEMPLO, limites: "x" })).toBeNull();
    expect(leerInforme({ ...EJEMPLO, pagina: null })).toBeNull();
  });
});

describe("unirPaginas", () => {
  it("concatena resultados y conserva los totales de la primera página", () => {
    const p1 = leerInforme(EJEMPLO)!;
    const p2 = leerInforme({ ...EJEMPLO, detecciones: 99, resultados: [{ ...EJEMPLO.resultados[0], obra_id: "otra" }], pagina: { limite: 2, total_resultados: 6, siguiente_cursor: null } })!;
    const unido = unirPaginas([p1, p2]);
    expect(unido.resultados.map((r) => r.obra_id)).toEqual(["7d0c", "otra"]);
    expect(unido.detecciones).toBe(0);
    expect(unido.pagina.siguiente_cursor).toBeNull();
  });
});

describe("interpretarFalloInforme", () => {
  it("404 informe_no_disponible → sin informe", () => {
    expect(interpretarFalloInforme(404, { error: { codigo: "informe_no_disponible", mensaje: "…" } }).tipo).toBe("sin_informe");
  });
  it("otros errores", () => {
    expect(interpretarFalloInforme(401, null).tipo).toBe("sesion");
    expect(interpretarFalloInforme(400, { error: { codigo: "parametro_invalido" } }).tipo).toBe("parametro");
    expect(interpretarFalloInforme(403, { error: { codigo: "prohibido" } }).tipo).toBe("no_disponible");
    expect(interpretarFalloInforme(500, { error: { codigo: "configuracion_invalida" } }).tipo).toBe("no_disponible");
    expect(interpretarFalloInforme(404, { error: { codigo: "creador_no_encontrado" } }).tipo).toBe("no_disponible");
  });
});

describe("formatearP", () => {
  it("usa notación científica para p-valores pequeños", () => {
    expect(formatearP(1)).toBe("1");
    expect(formatearP(0.0123)).toBe("0.0123");
    expect(formatearP(0.000032)).toBe("3.2 × 10⁻⁵");
    expect(formatearP(1e-300)).toBe("1.0 × 10⁻³⁰⁰");
    expect(formatearP(null)).toBe("—");
    expect(formatearP(0)).toBe("0");
  });
});

describe("agruparPorObra", () => {
  const r = (obra_id: string, titulo: string, nivel: string): ResultadoInforme => ({
    obra_id, titulo, modelo: `m-${nivel}`, prueba: "exacta", nivel, p_crudo: 1, p_ajustado: 1, canario_detectado: false,
  });
  it("agrupa por obra y pone primero las que tienen hallazgos", () => {
    const grupos = agruparPorObra([r("a", "Alfa", "sin_hallazgos"), r("b", "Beta", "sin_hallazgos"), r("b", "Beta", "evidencia"), r("c", "Gama", "indicio")]);
    expect(grupos.map((g) => [g.titulo, g.peor])).toEqual([["Beta", "evidencia"], ["Gama", "indicio"], ["Alfa", "sin_hallazgos"]]);
    expect(grupos[0].resultados).toHaveLength(2);
  });
});

describe("nombrePeriodo", () => {
  it("nombra el mes", () => {
    expect(nombrePeriodo("2026-12")).toBe("diciembre de 2026");
    expect(nombrePeriodo(null)).toBe("—");
  });
});

describe("mesesRecientes", () => {
  it("cuenta hacia atrás cruzando el año", () => {
    expect(mesesRecientes("2026-02", 4)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
    expect(mesesRecientes("2026-12")).toHaveLength(12);
  });
});
