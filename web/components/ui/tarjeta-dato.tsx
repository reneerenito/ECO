// Cifra con su etiqueta (ingresos, informe de auditoría). Reemplaza los `Tarjeta` duplicados.
// Dentro de un <dl> usa dt/dd (enLista); fuera, párrafos.

export function TarjetaDato({
  titulo,
  valor,
  nota,
  destacado = false,
  enLista = false,
}: {
  titulo: string;
  valor: React.ReactNode;
  nota?: React.ReactNode;
  /** La cifra principal del grupo: borde y valor en el color de ECO. */
  destacado?: boolean;
  /** true si la tarjeta va dentro de un <dl>. */
  enLista?: boolean;
}) {
  const Titulo = enLista ? "dt" : "p";
  const Valor = enLista ? "dd" : "p";
  return (
    <div
      className={`flex flex-col gap-1 rounded-panel border bg-superficie p-4 ${destacado ? "border-sello/40" : "border-linea"}`}
    >
      <Titulo className="text-sm text-apagado">{titulo}</Titulo>
      <Valor className={`text-2xl font-semibold tracking-tight tabular-nums ${destacado ? "text-sello" : "text-tinta"}`}>
        {valor}
      </Valor>
      {nota && <Valor className="text-xs text-apagado">{nota}</Valor>}
    </div>
  );
}
