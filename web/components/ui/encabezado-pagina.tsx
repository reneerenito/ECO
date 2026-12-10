// Encabezado de cada página del panel: enlace de regreso opcional, título, descripción y acciones.
import Link from "next/link";
import { IconoAtras } from "./iconos";

export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
  volver,
  extra,
}: {
  titulo: React.ReactNode;
  descripcion?: React.ReactNode;
  /** Botones o enlaces a la derecha del título (debajo en móvil). */
  acciones?: React.ReactNode;
  volver?: { href: string; etiqueta: string };
  /** Contenido bajo el título, por ejemplo insignias. */
  extra?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      {volver && (
        <Link
          href={volver.href}
          className="inline-flex w-fit items-center gap-1 rounded-control text-sm text-apagado transition-colors hover:text-sello"
        >
          <IconoAtras className="size-4" />
          {volver.etiqueta}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-tinta sm:text-[1.75rem]">{titulo}</h1>
          {descripcion && <p className="text-apagado">{descripcion}</p>}
        </div>
        {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
      </div>
      {extra}
    </header>
  );
}
