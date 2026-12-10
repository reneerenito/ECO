"use client";
// Selector de regla (el "semáforo") con su explicación, y campo de precio que solo aparece en "de pago".
import { useState } from "react";
import { DESCRIPCION_REGLA, ETIQUETA_REGLA, REGLAS, type Regla, esRegla } from "@/lib/obras";
import { Campo, MensajeCampo } from "./campo";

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
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2" disabled={props.deshabilitado}>
        <legend className="mb-1 text-sm font-medium">Regla de uso</legend>
        {REGLAS.map((r) => (
          <label
            key={r}
            className={`flex cursor-pointer gap-3 rounded-md border p-3 text-sm ${regla === r ? "border-emerald-700 bg-emerald-50" : "border-zinc-200"}`}
          >
            <input type="radio" name={nombre} value={r} checked={regla === r} onChange={() => setRegla(r)} className="mt-1" />
            <span>
              <span className="font-medium">{ETIQUETA_REGLA[r]}</span>
              <span className="block text-zinc-600">{DESCRIPCION_REGLA[r]}</span>
            </span>
          </label>
        ))}
        <MensajeCampo id={`${nombre}-error`} error={props.errorRegla} />
      </fieldset>
      {(regla === "de_pago" || props.precioSiempreVisible) && (
        <Campo
          nombre={props.nombrePrecio ?? "precio"}
          etiqueta={props.etiquetaPrecio ?? "Precio por consulta (USD)"}
          inputMode="decimal"
          valorInicial={props.precioInicial}
          error={props.errorPrecio}
          deshabilitado={props.deshabilitado}
          ayuda="Hasta 4 decimales, por ejemplo 0.02. ECO retiene una comisión del 15% de lo cobrado."
        />
      )}
    </div>
  );
}
