// Mientras carga una sección del panel: esqueleto neutro con la forma típica de una página
// (título, descripción y un bloque de contenido). El marco del panel sigue visible.
export default function Cargando() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-8">
      <span className="sr-only">Cargando…</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="h-8 w-48 animate-pulse rounded-control bg-linea/70" />
        <div className="h-4 w-full max-w-md animate-pulse rounded-control bg-linea/50" />
      </div>
      <div aria-hidden="true" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-panel border border-linea bg-superficie" />
        ))}
      </div>
      <div aria-hidden="true" className="flex flex-col overflow-hidden rounded-panel border border-linea bg-superficie">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-4 border-b border-linea/70 px-4 py-4 last:border-0">
            <div className="h-4 flex-1 animate-pulse rounded-control bg-linea/60" />
            <div className="h-4 w-20 animate-pulse rounded-control bg-linea/40" />
          </div>
        ))}
      </div>
    </div>
  );
}
