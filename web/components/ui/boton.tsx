// Botón de ECO. Solo presentación: no sabe nada de formularios ni de Server Actions.
// `claseBoton` sirve también para dar aspecto de botón a un <Link>.
import type { ButtonHTMLAttributes } from "react";

export type VarianteBoton = "principal" | "secundario" | "peligro" | "peligro-solido" | "fantasma";
export type TamanoBoton = "normal" | "chico";

const BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60";

const VARIANTES: Record<VarianteBoton, string> = {
  principal: "bg-sello text-white hover:bg-sello-hondo",
  secundario: "border border-linea bg-superficie text-tinta hover:border-apagado/50 hover:bg-papel",
  peligro: "border border-peligro/35 bg-superficie text-peligro hover:bg-peligro/5",
  // Solo para confirmar una acción destructiva dentro de un diálogo.
  "peligro-solido": "bg-peligro text-white hover:bg-peligro/90",
  fantasma: "text-tinta hover:bg-tinta/5",
};

const TAMANOS: Record<TamanoBoton, string> = {
  normal: "min-h-10 px-4 py-2 text-sm",
  chico: "min-h-8 px-3 py-1.5 text-sm",
};

export function claseBoton(variante: VarianteBoton = "principal", tamano: TamanoBoton = "normal"): string {
  return `${BASE} ${VARIANTES[variante]} ${TAMANOS[tamano]}`;
}

export function Boton({
  variante = "principal",
  tamano = "normal",
  className = "",
  type = "button",
  ...resto
}: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: VarianteBoton; tamano?: TamanoBoton }) {
  return <button type={type} className={`${claseBoton(variante, tamano)} ${className}`} {...resto} />;
}
