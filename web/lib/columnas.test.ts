import { describe, expect, it } from "vitest";
import * as columnas from "./columnas";

const listas = Object.entries(columnas).filter(
  ([nombre, valor]) => nombre.startsWith("COLUMNAS_") && nombre !== "COLUMNAS_PROHIBIDAS" && typeof valor === "string",
) as [string, string][];

describe("listas de columnas del panel", () => {
  it("hay listas que revisar", () => {
    expect(listas.length).toBeGreaterThanOrEqual(7);
  });

  it.each(listas)("%s no pide '*' ni columnas prohibidas", (_nombre, lista) => {
    const nombres = columnas.nombresDeColumnas(lista);
    expect(nombres).not.toContain("*");
    for (const prohibida of columnas.COLUMNAS_PROHIBIDAS) expect(nombres).not.toContain(prohibida);
  });

  it("auditoria_resultados pide exactamente las columnas concedidas por P4", () => {
    expect(columnas.nombresDeColumnas(columnas.COLUMNAS_AUDITORIA_RESULTADOS)).toEqual([
      "id", "corrida_id", "obra_id", "modelo_id", "prueba", "n_sondeos", "k_detecciones",
      "p_crudo", "p_ajustado", "nivel", "version_metodologia", "evaluado_en",
    ]);
  });
});
