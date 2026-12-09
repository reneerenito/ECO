// Campo de formulario con etiqueta y mensaje de error accesible.
export function Campo(props: {
  nombre: string;
  etiqueta: string;
  tipo?: string;
  autoComplete?: string;
  valorInicial?: string;
  error?: string;
}) {
  const idError = `${props.nombre}-error`;
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{props.etiqueta}</span>
      <input
        name={props.nombre}
        type={props.tipo ?? "text"}
        autoComplete={props.autoComplete}
        defaultValue={props.valorInicial}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? idError : undefined}
        className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-base outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 aria-invalid:border-red-600"
        required
      />
      {props.error && (
        <span id={idError} className="text-red-700">
          {props.error}
        </span>
      )}
    </label>
  );
}

export function Aviso({ tipo, children }: { tipo: "error" | "info" | "exito"; children: React.ReactNode }) {
  const estilos = {
    error: "border-red-200 bg-red-50 text-red-800",
    info: "border-sky-200 bg-sky-50 text-sky-900",
    exito: "border-emerald-200 bg-emerald-50 text-emerald-900",
  }[tipo];
  return (
    <div role={tipo === "error" ? "alert" : "status"} className={`rounded-md border px-3 py-2 text-sm ${estilos}`}>
      {children}
    </div>
  );
}
