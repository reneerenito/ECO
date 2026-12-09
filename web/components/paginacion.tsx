import Link from "next/link";

export function Paginacion({ pagina, total, url }: { pagina: number; total: number; url: (pagina: number) => string }) {
  if (total <= 1) return null;
  const clase = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100";
  return (
    <nav aria-label="Paginación" className="flex items-center justify-between gap-3 text-sm">
      {pagina > 1 ? <Link href={url(pagina - 1)} className={clase}>← Anterior</Link> : <span />}
      <span className="text-zinc-600">
        Página {pagina} de {total}
      </span>
      {pagina < total ? <Link href={url(pagina + 1)} className={clase}>Siguiente →</Link> : <span />}
    </nav>
  );
}
