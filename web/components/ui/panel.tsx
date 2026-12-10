// Superficie blanca con borde fino. Úsala para agrupar contenido que lo necesita (formularios, fichas),
// no para encajonar cada bloque de la página.

export function Panel({
  titulo,
  descripcion,
  acciones,
  children,
  como: Etiqueta = "section",
  className = "",
}: {
  titulo?: React.ReactNode;
  descripcion?: React.ReactNode;
  /** Algo a la derecha del título, por ejemplo una insignia. */
  acciones?: React.ReactNode;
  children: React.ReactNode;
  como?: "section" | "div" | "aside";
  className?: string;
}) {
  return (
    <Etiqueta className={`rounded-panel border border-linea bg-superficie p-5 sm:p-6 ${className}`}>
      {(titulo || acciones) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            {titulo && <h2 className="text-base font-semibold text-tinta">{titulo}</h2>}
            {descripcion && <p className="text-sm text-apagado">{descripcion}</p>}
          </div>
          {acciones}
        </div>
      )}
      {children}
    </Etiqueta>
  );
}
