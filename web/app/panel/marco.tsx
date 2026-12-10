// Marco visual del panel: barra lateral (escritorio y tablet), barra superior con menú (móvil) y
// área de contenido. Solo presentación: la sesión y el titular los resuelve app/panel/layout.tsx,
// que le pasa el nombre a mostrar y si hay que mostrar la navegación.
import Link from "next/link";
import { salir } from "@/app/auth/acciones";
import { claseBoton } from "@/components/ui/boton";
import { IconoMas, IconoSalir } from "@/components/ui/iconos";
import { Logotipo } from "@/components/ui/ondas";
import { MenuMovil } from "./menu-movil";
import { Navegacion } from "./navegacion";

export function MarcoPanel({
  nombre,
  conNavegacion,
  children,
}: {
  nombre: string;
  /** false cuando la cuenta aún no tiene perfil de creador: se ocultan las secciones. */
  conNavegacion: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      {/* Móvil: barra superior */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-tinta px-4 py-2 text-white md:hidden">
        <Link href="/panel" aria-label="ECO, ir al resumen" className="rounded-control">
          <Logotipo claro />
        </Link>
        <MenuMovil>
          <ContenidoBarra nombre={nombre} conNavegacion={conNavegacion} />
        </MenuMovil>
      </header>

      {/* Tablet (solo iconos) y escritorio: barra lateral fija */}
      <aside className="sticky top-0 hidden h-dvh shrink-0 flex-col bg-tinta text-white md:flex md:w-[4.5rem] lg:w-64">
        <div className="flex h-16 items-center px-5 md:max-lg:justify-center md:max-lg:px-0">
          <Link href="/panel" aria-label="ECO, ir al resumen" className="rounded-control focus-visible:outline-sello-claro">
            <Logotipo claro className="md:max-lg:[&>span:last-child]:sr-only" />
          </Link>
        </div>
        <ContenidoBarra nombre={nombre} conNavegacion={conNavegacion} compacta />
      </aside>

      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10">{children}</div>
      </main>
    </div>
  );
}

/** Lo que va dentro de la barra lateral y del menú móvil. */
function ContenidoBarra({ nombre, conNavegacion, compacta = false }: { nombre: string; conNavegacion: boolean; compacta?: boolean }) {
  const soloIcono = compacta ? "md:max-lg:sr-only" : "";
  return (
    <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 pb-4 pt-2">
      {conNavegacion && (
        <>
          <Link
            href="/panel/obras/nueva"
            title={compacta ? "Registrar obra" : undefined}
            className={`${claseBoton("principal")} w-full focus-visible:outline-sello-claro ${compacta ? "md:max-lg:px-0" : ""}`}
          >
            <IconoMas className="size-5 shrink-0" />
            <span className={soloIcono}>Registrar obra</span>
          </Link>
          <Navegacion compacta={compacta} />
        </>
      )}

      <div className="mt-auto flex flex-col gap-1 border-t border-tinta-elevada pt-4">
        <p className={`truncate px-3 text-sm font-medium text-white ${soloIcono}`} title={nombre}>
          {nombre}
        </p>
        <form action={salir}>
          <button
            type="submit"
            title={compacta ? "Cerrar sesión" : undefined}
            className={`flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-sm text-tinta-suave transition-colors hover:bg-tinta-elevada/60 hover:text-white focus-visible:outline-sello-claro ${compacta ? "md:max-lg:justify-center md:max-lg:px-0" : ""}`}
          >
            <IconoSalir className="size-5 shrink-0" />
            <span className={soloIcono}>Cerrar sesión</span>
          </button>
        </form>
      </div>
    </div>
  );
}
