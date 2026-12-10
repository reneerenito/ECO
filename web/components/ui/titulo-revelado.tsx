// Título que aparece palabra por palabra (sube y se enfoca), una sola vez al cargar.
// Para lectores de pantalla el texto va completo en un span oculto a la vista; las palabras animadas se ocultan a ellos.
// La animación vive en globals.css (.revelar-palabra) y se anula con «reducir movimiento».

export function TituloRevelado({
  texto,
  como: Etiqueta = "h1",
  className = "",
  retraso = 0,
}: {
  texto: string;
  como?: "h1" | "p";
  className?: string;
  /** Milisegundos antes de la primera palabra. */
  retraso?: number;
}) {
  const palabras = texto.split(" ");
  return (
    <Etiqueta className={className}>
      <span className="sr-only">{texto}</span>
      {palabras.map((palabra, i) => (
        <span key={i} aria-hidden="true">
          <span className="revelar-palabra" style={{ animationDelay: `${retraso + i * 70}ms` }}>
            {palabra}
          </span>
          {i < palabras.length - 1 ? " " : ""}
        </span>
      ))}
    </Etiqueta>
  );
}
