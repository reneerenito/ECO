import { describe, expect, it } from "vitest";
import {
  aUnidades, claveMes, comisionParaEstimar, comisionUnidades, inicioMes, mesAnterior, mesSiguiente, nombreMes,
  repartir, resumenMensual, type FilaConsultaIngreso, type FilaPago,
} from "./ingresos";

describe("dinero en unidades enteras", () => {
  it("convierte sin errores de punto flotante", () => {
    expect(aUnidades("0.0200")).toBe(200);
    expect(aUnidades(0.1) + aUnidades(0.2)).toBe(aUnidades(0.3));
    expect(aUnidades(null)).toBe(0);
    expect(aUnidades("basura")).toBe(0);
  });

  it("comisión con el redondeo de round(numeric, 4)", () => {
    expect(comisionUnidades(700, 15)).toBe(105); // 0.07 → 0.0105 (ejemplo del seed)
    expect(comisionUnidades(1, 15)).toBe(0); // 0.0001 × 15% = 0.000015 → 0
    expect(comisionUnidades(10, 15)).toBe(2); // 0.0015 → mitad: hacia arriba
    expect(comisionUnidades(0, 15)).toBe(0);
    expect(comisionUnidades(12_000, 12.5)).toBe(1_500);
  });

  it("comisión + neto = total siempre", () => {
    for (const total of [0, 1, 7, 333, 700, 12_345, 999_999]) {
      const r = repartir(total, 15);
      expect(r.comision + r.neto).toBe(total);
    }
  });
});

describe("meses en America/Mexico_City (−06:00)", () => {
  it("una consulta del 30 nov 23:30 local cae en noviembre aunque en UTC ya sea diciembre", () => {
    expect(claveMes("2026-12-01T05:30:00Z")).toBe("2026-11");
    expect(claveMes("2026-12-01T06:00:00Z")).toBe("2026-12");
  });

  it("navega meses y arma el inicio del mes", () => {
    expect(mesSiguiente("2026-12")).toBe("2027-01");
    expect(mesAnterior("2027-01")).toBe("2026-12");
    expect(inicioMes("2026-11")).toBe("2026-11-01T00:00:00-06:00");
    expect(nombreMes("2026-11")).toBe("Noviembre de 2026");
  });
});

// Datos del seed de Ana (noviembre 2026) + el pago de octubre.
const consultas: FilaConsultaIngreso[] = [
  { resultado: "respondida", pagada: true, costo: "0.0200", creado_en: "2026-11-03T16:15:00Z" },
  { resultado: "respondida", pagada: true, costo: "0.0200", creado_en: "2026-11-09T00:40:00Z" },
  { resultado: "respondida", pagada: true, costo: "0.0300", creado_en: "2026-11-12T15:05:00Z" },
  { resultado: "respondida", pagada: false, costo: "0", creado_en: "2026-11-15T18:00:00Z" }, // libre
  { resultado: "pago_requerido", pagada: false, costo: "0.0300", creado_en: "2026-11-20T22:30:00Z" }, // 402: no es ingreso
];
const pagos: FilaPago[] = [
  {
    periodo_inicio: "2026-10-01", periodo_fin: "2026-10-31", num_consultas: 60, total_cobrado: "1.2000",
    comision_pct: "15.00", comision: "0.1800", monto_creador: "1.0200", estado: "pagado",
  },
];

describe("resumenMensual", () => {
  const r = resumenMensual(consultas, pagos, "2026-12");

  it("ordena del mes actual hacia atrás e incluye el mes actual aunque esté en cero", () => {
    expect(r.map((m) => m.mes)).toEqual(["2026-12", "2026-11", "2026-10"]);
    expect(r[0]).toMatchObject({ tipo: "estimado", consultasCobradas: 0, reparto: { total: 0, comision: 0, neto: 0 } });
  });

  it("noviembre (sin liquidar) se estima solo con respondida + pagada: 0.07 → 0.0105 + 0.0595", () => {
    expect(r[1]).toMatchObject({ tipo: "estimado", consultasCobradas: 3, comisionPct: 15, reparto: { total: 700, comision: 105, neto: 595 } });
  });

  it("octubre muestra lo liquidado en pagos, no una estimación", () => {
    expect(r[2]).toMatchObject({ tipo: "liquidado", estadoPago: "pagado", consultasCobradas: 60, reparto: { total: 12_000, comision: 1_800, neto: 10_200 } });
  });

  it("la comisión estimada usa la de la última liquidación o 15", () => {
    expect(comisionParaEstimar([])).toBe(15);
    expect(comisionParaEstimar([{ periodo_inicio: "2026-09-01", comision_pct: "10" }, { periodo_inicio: "2026-10-01", comision_pct: "12.5" }])).toBe(12.5);
  });
});
