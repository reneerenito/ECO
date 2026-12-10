// El motivo de ECO: un punto (la obra sellada) y tres arcos que se alejan (su eco cuando una IA la usa).
// Decorativo: se oculta a lectores de pantalla. Úsalo solo donde lo indica la skill eco-ui
// (logotipo, saludo del Resumen, ingreso/registro, estado vacío de Obras), nunca animado en bucle.

export function Ondas({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 40" fill="none" aria-hidden="true" focusable="false" className={className}>
      <circle cx="8" cy="20" r="4" fill="currentColor" />
      <path d="M17 11.5a12 12 0 0 1 0 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M25 6a19.5 19.5 0 0 1 0 28" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".6" />
      <path d="M33 1.5a26.5 26.5 0 0 1 0 37" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".3" />
    </svg>
  );
}

/** Logotipo: el motivo con la palabra ECO. `claro` para fondos oscuros (barra lateral). */
export function Logotipo({ claro = false, className = "" }: { claro?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <Ondas className={`h-6 w-auto ${claro ? "text-sello-claro" : "text-sello"}`} />
      <span className={`text-lg font-bold tracking-[0.08em] ${claro ? "text-white" : "text-tinta"}`}>ECO</span>
    </span>
  );
}
