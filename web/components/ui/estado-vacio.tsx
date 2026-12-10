// Estado vacío: explica qué falta y qué hacer. Con `ondas`, muestra el motivo de ECO
// (solo en los lugares acordados, como el listado de obras).
import { Ondas } from "./ondas";

export function EstadoVacio({
  titulo,
  children,
  acciones,
  ondas = false,
}: {
  titulo: React.ReactNode;
  children?: React.ReactNode;
  acciones?: React.ReactNode;
  ondas?: boolean;
}) {
  return (
    <div role="status" className="flex flex-col items-start gap-4 rounded-panel border border-dashed border-linea bg-superficie p-6 sm:p-8">
      {ondas && <Ondas className="h-10 w-auto text-sello" />}
      <div className="flex max-w-prose flex-col gap-1">
        <p className="font-semibold text-tinta">{titulo}</p>
        {children && <div className="text-sm text-apagado">{children}</div>}
      </div>
      {acciones && <div className="flex flex-wrap gap-2">{acciones}</div>}
    </div>
  );
}
