// Cálculo de ingresos del creador. Funciones puras (con pruebas).
//
// Regla de ingreso (confirmada por P2): una fila de `consultas` genera ingreso solo si
// resultado = 'respondida' AND pagada = true. El ingreso es la suma de `costo`.
//
// Dinero en ENTEROS de diezmilésimas de dólar ("unidades", 1 USD = 10 000 u). `costo` es
// numeric(10,4), así que cualquier valor es un entero exacto en esta unidad y la suma no arrastra
// errores de punto flotante (0.1 + 0.2 ≠ 0.3 en JavaScript).

export const UNIDADES_POR_USD = 10_000;

/** "0.0200" | 0.02 → 200. Redondea por si llegara un valor con más de 4 decimales. */
export function aUnidades(valor: number | string | null | undefined): number {
  const n = Number(valor ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * UNIDADES_POR_USD);
}

export function aUsd(unidades: number): number {
  return unidades / UNIDADES_POR_USD;
}

/**
 * Comisión de ECO en unidades: round(total × pct / 100, 4), con el mismo redondeo que el
 * round() de numeric en Postgres (mitad hacia arriba para positivos). Se hace con enteros:
 * pct se lleva a centésimas (15.00 → 1500), igual que la columna comision_pct numeric(5,2).
 */
export function comisionUnidades(totalUnidades: number, comisionPct: number): number {
  if (totalUnidades <= 0) return 0;
  const pctCentesimas = Math.round(comisionPct * 100);
  return Math.floor((totalUnidades * pctCentesimas + 5_000) / 10_000);
}

export interface Reparto {
  total: number;
  comision: number;
  neto: number;
}

/** monto_creador = total − comisión: así comision + neto = total siempre, sin perder centavos. */
export function repartir(totalUnidades: number, comisionPct: number): Reparto {
  const comision = comisionUnidades(totalUnidades, comisionPct);
  return { total: totalUnidades, comision, neto: totalUnidades - comision };
}

export interface FilaConsultaIngreso {
  resultado: string;
  pagada: boolean;
  costo: number | string;
  creado_en: string;
}

export function esIngreso(fila: Pick<FilaConsultaIngreso, "resultado" | "pagada">): boolean {
  return fila.resultado === "respondida" && fila.pagada === true;
}

// ---------------------------------------------------------------------------------------------
// Meses en la zona horaria de ECO.
// America/Mexico_City no tiene horario de verano desde 2022: su desfase es fijo, −06:00.
// ---------------------------------------------------------------------------------------------
export const ZONA_HORARIA = "America/Mexico_City";
export const DESFASE_ZONA = "-06:00";

const PARTES_MES = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_HORARIA, year: "numeric", month: "2-digit" });

/** Clave AAAA-MM del mes local de un instante. */
export function claveMes(instante: string | Date): string {
  const partes = PARTES_MES.formatToParts(typeof instante === "string" ? new Date(instante) : instante);
  const anio = partes.find((p) => p.type === "year")?.value;
  const mes = partes.find((p) => p.type === "month")?.value;
  return `${anio}-${mes}`;
}

export function mesSiguiente(clave: string): string {
  const [a, m] = clave.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
}

export function mesAnterior(clave: string): string {
  const [a, m] = clave.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

/** Instante ISO en que empieza un mes local, por ejemplo 2026-12 → 2026-12-01T00:00:00-06:00. */
export function inicioMes(clave: string): string {
  return `${clave}-01T00:00:00${DESFASE_ZONA}`;
}

const NOMBRE_MES = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });
export function nombreMes(clave: string): string {
  const texto = NOMBRE_MES.format(new Date(`${clave}-15T12:00:00Z`));
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// ---------------------------------------------------------------------------------------------
// Resumen por mes: estimado (desde consultas) o liquidado (desde pagos)
// ---------------------------------------------------------------------------------------------
export interface FilaPago {
  periodo_inicio: string;
  periodo_fin: string;
  num_consultas: number;
  total_cobrado: number | string;
  comision_pct: number | string;
  comision: number | string;
  monto_creador: number | string;
  estado: string;
}

export interface MesIngresos {
  mes: string;
  consultasCobradas: number;
  reparto: Reparto;
  comisionPct: number;
  /** "liquidado": hay fila en pagos y se muestran SUS montos. "estimado": aún no se liquida. */
  tipo: "liquidado" | "estimado";
  estadoPago?: string;
}

/** Agrupa las consultas que son ingreso por mes local. */
export function agruparPorMes(filas: FilaConsultaIngreso[]): Map<string, { unidades: number; consultas: number }> {
  const meses = new Map<string, { unidades: number; consultas: number }>();
  for (const f of filas) {
    if (!esIngreso(f)) continue;
    const clave = claveMes(f.creado_en);
    const actual = meses.get(clave) ?? { unidades: 0, consultas: 0 };
    actual.unidades += aUnidades(f.costo);
    actual.consultas += 1;
    meses.set(clave, actual);
  }
  return meses;
}

/** Comisión a usar en estimaciones: la de la liquidación más reciente o, si no hay, 15 (defecto de pagos.comision_pct). */
export const COMISION_PCT_POR_DEFECTO = 15;
export function comisionParaEstimar(pagos: Pick<FilaPago, "periodo_inicio" | "comision_pct">[]): number {
  const ultimo = [...pagos].sort((a, b) => b.periodo_inicio.localeCompare(a.periodo_inicio))[0];
  const pct = Number(ultimo?.comision_pct);
  return Number.isFinite(pct) && ultimo ? pct : COMISION_PCT_POR_DEFECTO;
}

/**
 * Une estimaciones y liquidaciones, del mes más reciente al más antiguo.
 * Solo considera pagos mensuales (periodo_inicio el día 1): un pago de otro periodo se lista en el
 * historial de pagos, pero no reemplaza la estimación de un mes.
 */
export function resumenMensual(filas: FilaConsultaIngreso[], pagos: FilaPago[], mesActual: string): MesIngresos[] {
  const pct = comisionParaEstimar(pagos);
  const estimados = agruparPorMes(filas);
  const liquidados = new Map(pagos.filter((p) => p.periodo_inicio.endsWith("-01")).map((p) => [p.periodo_inicio.slice(0, 7), p]));

  const claves = new Set<string>([mesActual, ...estimados.keys(), ...liquidados.keys()]);
  return [...claves]
    .sort((a, b) => b.localeCompare(a))
    .map((mes): MesIngresos => {
      const pago = liquidados.get(mes);
      if (pago) {
        return {
          mes,
          tipo: "liquidado",
          estadoPago: pago.estado,
          consultasCobradas: pago.num_consultas,
          comisionPct: Number(pago.comision_pct),
          reparto: {
            total: aUnidades(pago.total_cobrado),
            comision: aUnidades(pago.comision),
            neto: aUnidades(pago.monto_creador),
          },
        };
      }
      const e = estimados.get(mes) ?? { unidades: 0, consultas: 0 };
      return { mes, tipo: "estimado", consultasCobradas: e.consultas, comisionPct: pct, reparto: repartir(e.unidades, pct) };
    });
}
