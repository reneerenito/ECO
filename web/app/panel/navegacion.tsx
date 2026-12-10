"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SECCIONES } from "./secciones";


export function Navegacion() {
  const actual = usePathname();
  return (
    <nav aria-label="Secciones del panel" className="flex flex-wrap gap-1">
      {SECCIONES.map((s) => {
        const activa = s.href === "/panel" ? actual === "/panel" : actual.startsWith(s.href);
        return (
          <Link
            key={s.href}
            href={s.href}
            aria-current={activa ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${activa ? "bg-emerald-700 text-white" : "text-zinc-700 hover:bg-zinc-200"}`}
          >
            {s.etiqueta}
          </Link>
        );
      })}
    </nav>
  );
}
