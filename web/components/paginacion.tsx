import Link from "next/link";
import { claseBoton } from "./ui/boton";
import { IconoAnterior, IconoSiguiente } from "./ui/iconos";

export function Paginacion({ pagina, total, url }: { pagina: number; total: number; url: (pagina: number) => string }) {
  if (total <= 1) return null;
  const clase = claseBoton("secundario", "chico");
  return (
    <nav aria-label="Paginación" className="flex items-center justify-between gap-3 text-sm">
      {pagina > 1 ? (
        <Link href={url(pagina - 1)} className={clase}>
          <IconoAnterior className="size-4" />
          Anterior
        </Link>
      ) : (
        <span />
      )}
      <span className="text-apagado tabular-nums">
        Página {pagina} de {total}
      </span>
      {pagina < total ? (
        <Link href={url(pagina + 1)} className={clase}>
          Siguiente
          <IconoSiguiente className="size-4" />
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
