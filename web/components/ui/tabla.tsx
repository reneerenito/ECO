// Tabla de ECO: contenedor con scroll horizontal, cabecera discreta y filas separadas por líneas finas.
// Solo presentación; las filas y celdas las arma cada página.
import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";

export function Tabla({ children, etiqueta }: { children: ReactNode; /** Descripción accesible de la tabla. */ etiqueta?: string }) {
  return (
    <div className="overflow-x-auto rounded-panel border border-linea bg-superficie">
      <table className="w-full border-collapse text-left text-sm" aria-label={etiqueta}>
        {children}
      </table>
    </div>
  );
}

export function CabeceraTabla({ children }: { children: ReactNode }) {
  return <thead className="border-b border-linea bg-papel/60 text-apagado">{children}</thead>;
}

/** Fila del cuerpo: separada por una línea fina y con un fondo leve al pasar el ratón. */
export const CLASE_FILA = "border-b border-linea/70 transition-colors duration-150 last:border-0 hover:bg-papel/50";

type Alineacion = { numerico?: boolean };

export function Th({ numerico, className = "", ...resto }: ThHTMLAttributes<HTMLTableCellElement> & Alineacion) {
  return (
    <th
      scope="col"
      className={`px-4 py-2.5 text-xs font-medium ${numerico ? "text-right" : ""} ${className}`}
      {...resto}
    />
  );
}

export function Td({ numerico, className = "", ...resto }: TdHTMLAttributes<HTMLTableCellElement> & Alineacion) {
  return <td className={`px-4 py-3 align-middle ${numerico ? "text-right tabular-nums" : ""} ${className}`} {...resto} />;
}
