"use client";
// Error inesperado al mostrar una sección del panel. No muestra detalles técnicos (podrían filtrar datos):
// solo el identificador que Next asigna, para buscarlo en los registros del servidor.
import Link from "next/link";
import { claseBoton } from "@/components/ui/boton";
import { IconoAlerta } from "@/components/ui/iconos";

export default function ErrorPanel({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div role="alert" className="flex flex-col items-start gap-4 rounded-panel border border-peligro/25 bg-superficie p-6 sm:p-8">
      <IconoAlerta className="size-6 text-peligro" />
      <div className="flex max-w-prose flex-col gap-1">
        <h1 className="text-lg font-semibold text-tinta">No se pudo mostrar esta sección</h1>
        <p className="text-sm text-apagado">
          Puede ser un problema de conexión con ECO. Vuelve a intentarlo; si sigue fallando, avisa al equipo de ECO
          {digest ? " con este código" : ""}.
        </p>
        {digest && <p className="font-mono text-xs text-apagado">{digest}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => retry()} className={claseBoton("principal")}>
          Reintentar
        </button>
        <Link href="/panel" className={claseBoton("secundario")}>
          Ir al resumen
        </Link>
      </div>
    </div>
  );
}
