// El semáforo: tres franjas de luz muy tenues con los colores de las reglas de ECO (libre en azul,
// de pago en verde, prohibida en rojo) que «respiran» lentamente detrás del contenido.
// Solo CSS (globals.css, .semaforo). Decorativo; con «reducir movimiento» queda quieto.

export function FondoSemaforo({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`semaforo pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      <span className="semaforo-libre" />
      <span className="semaforo-pago" />
      <span className="semaforo-prohibida" />
    </div>
  );
}
