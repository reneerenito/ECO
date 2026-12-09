// Formato de dinero y fechas para el creador (México).
const DINERO = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const FECHA = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeZone: "America/Mexico_City" });
const FECHA_HORA = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Mexico_City",
});

export function formatearDinero(valor: number | string | null | undefined): string {
  const n = Number(valor ?? 0);
  return DINERO.format(Number.isFinite(n) ? n : 0);
}

export function formatearFecha(valor: string | null | undefined): string {
  return valor ? FECHA.format(new Date(valor)) : "—";
}

export function formatearFechaHora(valor: string | null | undefined): string {
  return valor ? FECHA_HORA.format(new Date(valor)) : "—";
}
