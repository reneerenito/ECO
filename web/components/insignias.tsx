import { ETIQUETA_ESTADO, ETIQUETA_REGLA, esEstado, esRegla } from "@/lib/obras";

const COLOR_REGLA = {
  libre: "bg-sky-100 text-sky-900",
  de_pago: "bg-emerald-100 text-emerald-900",
  prohibido: "bg-red-100 text-red-900",
} as const;

const COLOR_ESTADO = {
  procesando: "bg-amber-100 text-amber-900",
  lista: "bg-emerald-100 text-emerald-900",
  error: "bg-red-100 text-red-900",
  retirada: "bg-zinc-200 text-zinc-700",
} as const;

const BASE = "inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium";

export function InsigniaRegla({ regla }: { regla: string }) {
  if (!esRegla(regla)) return <span className={BASE}>{regla}</span>;
  return <span className={`${BASE} ${COLOR_REGLA[regla]}`}>{ETIQUETA_REGLA[regla]}</span>;
}

export function InsigniaEstado({ estado }: { estado: string }) {
  if (!esEstado(estado)) return <span className={BASE}>{estado}</span>;
  return <span className={`${BASE} ${COLOR_ESTADO[estado]}`}>{ETIQUETA_ESTADO[estado]}</span>;
}
