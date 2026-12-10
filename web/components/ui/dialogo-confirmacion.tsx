"use client";
// Ventana de confirmación de ECO: sustituye a window.confirm. Solo presentación: no llama a
// acciones ni lee datos; avisa con onConfirmar/onCancelar y quien la usa decide qué hacer.
// Usa <dialog> nativo con showModal(): bloquea el resto de la página, mantiene el foco dentro,
// se cierra con Escape (cuenta como cancelar) y devuelve el foco al elemento que la abrió.
// El foco empieza en «Cancelar» para que un Enter por inercia no ejecute la acción peligrosa.
import { useEffect, useId, useRef } from "react";
import { claseBoton } from "@/components/ui/boton";
import { IconoAlerta } from "@/components/ui/iconos";

export function DialogoConfirmacion({
  abierto,
  titulo,
  descripcion,
  confirmar,
  cancelar = "Cancelar",
  peligro = false,
  onConfirmar,
  onCancelar,
}: {
  abierto: boolean;
  titulo: string;
  descripcion: string;
  confirmar: string;
  cancelar?: string;
  peligro?: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const botonCancelar = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierto && !d.open) {
      d.showModal();
      botonCancelar.current?.focus();
    } else if (!abierto && d.open) {
      d.close();
    }
  }, [abierto]);

  return (
    <dialog
      ref={dialogo}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-descripcion`}
      // Escape: el navegador cierra el diálogo; lo tratamos como cancelar.
      onCancel={(e) => {
        e.preventDefault();
        onCancelar();
      }}
      // Clic en el fondo oscuro (fuera de la tarjeta): cancelar.
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancelar();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] max-w-none rounded-panel border border-linea bg-transparent p-0 text-tinta shadow-[0_24px_48px_-12px_rgb(20_32_29/0.35)] backdrop:bg-tinta/55 backdrop:backdrop-blur-[2px] open:animate-[entrada-suave_160ms_ease-out]"
    >
      <div className="flex flex-col gap-5 bg-superficie p-6">
        <div className="flex gap-4">
          <span
            aria-hidden="true"
            className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full ${
              peligro ? "bg-peligro/10 text-peligro" : "bg-sello/10 text-sello"
            }`}
          >
            <IconoAlerta className="size-5" />
          </span>
          <div className="flex flex-col gap-1.5 pt-1">
            <h2 id={`${id}-titulo`} className="text-base font-semibold">
              {titulo}
            </h2>
            <p id={`${id}-descripcion`} className="text-sm leading-relaxed text-apagado">
              {descripcion}
            </p>
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={botonCancelar} type="button" onClick={onCancelar} className={claseBoton("secundario")}>
            {cancelar}
          </button>
          <button
            type="button"
            onClick={onConfirmar}
            className={claseBoton(peligro ? "peligro-solido" : "principal")}
          >
            {confirmar}
          </button>
        </div>
      </div>
    </dialog>
  );
}
