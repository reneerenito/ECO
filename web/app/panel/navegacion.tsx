"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ICONO_SECCION } from "./iconos-secciones";
import { SECCIONES } from "./secciones";

/**
 * Secciones del panel en vertical, sobre el fondo oscuro de la barra lateral.
 * `compacta`: en tablet (md a lg) solo se ven los iconos; el texto sigue ahí para lectores de pantalla.
 */
export function Navegacion({ compacta = false }: { compacta?: boolean }) {
  const actual = usePathname();
  return (
    <nav aria-label="Secciones del panel">
      <ul className="flex flex-col gap-0.5">
        {SECCIONES.map((s) => {
          const activa = s.href === "/panel" ? actual === "/panel" : actual.startsWith(s.href);
          const Icono = ICONO_SECCION[s.href];
          return (
            <li key={s.href}>
              <Link
                href={s.href}
                aria-current={activa ? "page" : undefined}
                title={compacta ? s.etiqueta : undefined}
                className={`group relative flex min-h-10 items-center gap-3 rounded-control px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-sello-claro ${
                  compacta ? "md:max-lg:justify-center md:max-lg:px-0" : ""
                } ${activa ? "bg-tinta-elevada text-white" : "text-tinta-suave hover:bg-tinta-elevada/60 hover:text-white"}`}
              >
                {activa && (
                  <span aria-hidden="true" className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-sello-claro" />
                )}
                {Icono && <Icono className={`size-5 shrink-0 ${activa ? "text-sello-claro" : ""}`} />}
                <span className={compacta ? "md:max-lg:sr-only" : ""}>{s.etiqueta}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
