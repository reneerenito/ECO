"use client";
// Menú del panel en móvil. Solo abre y cierra un panel lateral: no lee datos ni llama a acciones.
// Usa <dialog> nativo: mantiene el foco dentro mientras está abierto, se cierra con Escape y
// devuelve el foco al botón que lo abrió. También se cierra al elegir un enlace.
import { useRef, useState } from "react";
import { IconoCerrar, IconoMenu } from "@/components/ui/iconos";

export function MenuMovil({ children }: { children: React.ReactNode }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [abierto, setAbierto] = useState(false);

  function abrir() {
    dialogo.current?.showModal();
    setAbierto(true);
  }
  function cerrar() {
    dialogo.current?.close();
  }

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        aria-label="Abrir menú"
        aria-expanded={abierto}
        aria-controls="menu-panel"
        className="inline-flex size-10 items-center justify-center rounded-control text-white transition-colors hover:bg-tinta-elevada focus-visible:outline-sello-claro"
      >
        <IconoMenu />
      </button>
      <dialog
        ref={dialogo}
        id="menu-panel"
        aria-label="Menú del panel"
        onClose={() => setAbierto(false)}
        // Clic en el fondo (fuera del panel) o en un enlace: cerrar.
        onClick={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).closest("a")) cerrar();
        }}
        className="m-0 h-dvh max-h-none w-[min(18rem,85vw)] max-w-none bg-transparent p-0 backdrop:bg-tinta/50 open:animate-[entrar-menu_180ms_ease-out]"
      >
        <div className="flex h-full flex-col bg-tinta text-white">
          <div className="flex justify-end p-3">
            <button
              type="button"
              onClick={cerrar}
              aria-label="Cerrar menú"
              className="inline-flex size-10 items-center justify-center rounded-control text-tinta-suave transition-colors hover:bg-tinta-elevada hover:text-white focus-visible:outline-sello-claro"
            >
              <IconoCerrar />
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
