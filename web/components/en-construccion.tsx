// Marcador de una sección del panel que se implementa en una etapa posterior.
export function EnConstruccion({ titulo, etapa, descripcion }: { titulo: string; etapa: number; descripcion: string }) {
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">{titulo}</h1>
      <p className="text-zinc-600">{descripcion}</p>
      <p className="w-fit rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">
        En construcción · Etapa {etapa}
      </p>
    </section>
  );
}
