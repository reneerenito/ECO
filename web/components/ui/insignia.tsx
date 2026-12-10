// Insignia de estado. Un solo lugar para los colores semánticos de ECO; el texto lo decide quien la usa
// (las etiquetas siguen en lib/ y en cada página). El color nunca es la única señal: siempre hay palabra.

export type TonoInsignia = "verde" | "azul" | "rojo" | "ambar" | "gris";

const TONOS: Record<TonoInsignia, string> = {
  verde: "bg-sello/10 text-sello",
  azul: "bg-libre/10 text-libre",
  rojo: "bg-peligro/10 text-peligro",
  ambar: "bg-alerta/12 text-alerta",
  gris: "bg-tinta/[0.06] text-apagado",
};

export function Insignia({
  tono = "gris",
  icono,
  title,
  children,
}: {
  tono?: TonoInsignia;
  /** Icono antes del texto (por ejemplo, el estado de una obra). Es decorativo: el texto es lo que se lee. */
  icono?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONOS[tono]}`}
    >
      {icono}
      {children}
    </span>
  );
}
