// Campo de formulario con etiqueta y mensaje de error accesible.
// Rediseño (etapa 1): cambia solo el estilo. Las props, los `name`, los ids `<nombre>-error` y los
// atributos ARIA son los mismos de antes.
import { claseBoton } from "./ui/boton";
import { IconoAlerta, IconoExito, IconoInfo } from "./ui/iconos";

export function Campo(props: {
  nombre: string;
  etiqueta: string;
  tipo?: string;
  autoComplete?: string;
  valorInicial?: string;
  error?: string;
  requerido?: boolean;
  deshabilitado?: boolean;
  inputMode?: "decimal" | "url" | "email" | "text";
  ayuda?: string;
}) {
  const idError = `${props.nombre}-error`;
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-tinta">{props.etiqueta}</span>
      <input
        name={props.nombre}
        type={props.tipo ?? "text"}
        autoComplete={props.autoComplete}
        defaultValue={props.valorInicial}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? idError : undefined}
        className={CLASE_ENTRADA}
        required={props.requerido ?? true}
        disabled={props.deshabilitado}
        inputMode={props.inputMode}
      />
      {props.ayuda && !props.error && <span className="text-apagado">{props.ayuda}</span>}
      {props.error && (
        <span id={idError} className="text-peligro">
          {props.error}
        </span>
      )}
    </label>
  );
}

/** Estilo de inputs, selects y textareas. Se conserva el nombre para no romper importaciones. */
export const CLASE_ENTRADA =
  "min-h-10 rounded-control border border-linea bg-superficie px-3 py-2 text-base text-tinta shadow-none outline-none transition-colors duration-150 placeholder:text-apagado/70 hover:border-apagado/50 focus-visible:border-sello focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-sello/20 disabled:cursor-not-allowed disabled:bg-papel disabled:text-apagado aria-invalid:border-peligro aria-invalid:focus-visible:ring-peligro/20";

/** Botón principal. Alias de claseBoton("principal"), se conserva para no romper importaciones. */
export const CLASE_BOTON = claseBoton("principal");

export function MensajeCampo({ id, error }: { id: string; error?: string }) {
  return error ? (
    <span id={id} className="text-peligro">
      {error}
    </span>
  ) : null;
}

const ESTILO_AVISO = {
  error: { caja: "border-peligro/25 bg-peligro/[0.06]", icono: "text-peligro", Icono: IconoAlerta },
  info: { caja: "border-libre/20 bg-libre/[0.05]", icono: "text-libre", Icono: IconoInfo },
  exito: { caja: "border-sello/25 bg-sello/[0.06]", icono: "text-sello", Icono: IconoExito },
} as const;

export function Aviso({ tipo, children }: { tipo: "error" | "info" | "exito"; children: React.ReactNode }) {
  const { caja, icono, Icono } = ESTILO_AVISO[tipo];
  return (
    <div
      role={tipo === "error" ? "alert" : "status"}
      className={`flex gap-3 rounded-control border px-3.5 py-3 text-sm text-tinta ${caja}`}
    >
      <Icono className={`mt-px size-5 shrink-0 ${icono}`} />
      <div className="min-w-0 flex-1 [&_a]:font-medium [&_a]:text-sello [&_a]:underline [&_a]:underline-offset-2">{children}</div>
    </div>
  );
}
