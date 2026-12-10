"use client";
// Selector de regla (el "semáforo") con su explicación, y campo de precio que solo aparece en "de pago".
// Rediseño: tres tarjetas con el color de cada regla. Los radios, sus `name`/`value`, el estado y el
// campo de precio son los mismos de antes.
import { useState } from "react";
import { DESCRIPCION_REGLA, ETIQUETA_REGLA, REGLAS, type Regla, esRegla } from "@/lib/obras";
import { Campo, MensajeCampo } from "./campo";

const ESTILO_REGLA: Record<Regla, { activa: string; radio: string }> = {
  libre: { activa: "border-libre bg-libre/[0.05] ring-1 ring-libre", radio: "accent-libre" },
  de_pago: { activa: "border-sello bg-sello/[0.05] ring-1 ring-sello", radio: "accent-sello" },
  prohibido: { activa: "border-peligro bg-peligro/[0.04] ring-1 ring-peligro", radio: "accent-peligro" },
};

export function SelectorRegla(props: {
  nombre?: string;
  reglaInicial: string;
  precioInicial: string;
  nombrePrecio?: string;
  etiquetaPrecio?: string;
  deshabilitado?: boolean;
  errorRegla?: string;
  errorPrecio?: string;
  /** En el perfil el precio por defecto se muestra siempre. */
  precioSiempreVisible?: boolean;
}) {
  const [regla, setRegla] = useState<Regla>(esRegla(props.reglaInicial) ? props.reglaInicial : "de_pago");
  const nombre = props.nombre ?? "regla";
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={props.deshabilitado}>
        <legend className="mb-1.5 text-sm font-medium text-tinta">Regla de uso</legend>
        <div className="grid gap-2 md:grid-cols-3">
          {REGLAS.map((r) => {
            const e = ESTILO_REGLA[r];
            const elegida = regla === r;
            return (
              <label
                key={r}
                className={`flex cursor-pointer gap-3 rounded-control border p-3.5 text-sm transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sello has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70 ${
                  elegida ? e.activa : "border-linea bg-superficie hover:border-apagado/50"
                }`}
              >
                <input
                  type="radio"
                  name={nombre}
                  value={r}
                  checked={elegida}
                  onChange={() => setRegla(r)}
                  className={`mt-0.5 size-4 shrink-0 ${e.radio} focus-visible:outline-none`}
                />
                <span className="flex flex-col gap-1">
                  <span className="font-semibold text-tinta">{ETIQUETA_REGLA[r]}</span>
                  <span className="text-apagado">{DESCRIPCION_REGLA[r]}</span>
                </span>
              </label>
            );
          })}
        </div>
        <MensajeCampo id={`${nombre}-error`} error={props.errorRegla} />
      </fieldset>
      {(regla === "de_pago" || props.precioSiempreVisible) && (
        <div className="sm:max-w-sm">
          <Campo
            nombre={props.nombrePrecio ?? "precio"}
            etiqueta={props.etiquetaPrecio ?? "Precio por consulta (USD)"}
            inputMode="decimal"
            valorInicial={props.precioInicial}
            error={props.errorPrecio}
            deshabilitado={props.deshabilitado}
            ayuda="Hasta 4 decimales, por ejemplo 0.02. ECO retiene una comisión del 15% de lo cobrado."
          />
        </div>
      )}
    </div>
  );
}
