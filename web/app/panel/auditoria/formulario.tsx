"use client";
import { Aviso, CLASE_BOTON, MensajeCampo } from "@/components/campo";
import { useAccionFormulario } from "@/components/usar-accion";
import { AVISO_BORRADOR, AVISO_CONSENTIMIENTO } from "@/lib/auditoria";
import type { EstadoAccion } from "../obras/acciones";
import { cambiarConsentimiento } from "./acciones";

export function FormularioConsentimiento({ activa }: { activa: boolean }) {
  const [estado, alEnviar, enviando] = useAccionFormulario<EstadoAccion>(cambiarConsentimiento, {});

  return (
    <form onSubmit={alEnviar} className="flex flex-col gap-4" noValidate>
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      {estado.ok && <Aviso tipo="exito">{estado.mensaje}</Aviso>}

      {activa ? (
        <>
          <input type="hidden" name="accion" value="desactivar" />
          <p className="text-sm text-zinc-700">
            Si la desactivas, dejamos de consultar tus obras desde el siguiente lote y retiramos sus marcas en la próxima
            siembra. Tus informes anteriores se conservan.
          </p>
          <button type="submit" disabled={enviando} className="self-start rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-60">
            {enviando ? "Desactivando…" : "Desactivar auditoría"}
          </button>
        </>
      ) : (
        <>
          <input type="hidden" name="accion" value="activar" />
          <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-zinc-800">
            <p className="mb-2 inline-block rounded bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900">{AVISO_BORRADOR}</p>
            <h3 className="mb-2 font-semibold">Aviso al activar la auditoría</h3>
            {AVISO_CONSENTIMIENTO.map((parrafo) => (
              <p key={parrafo} className="mb-2 last:mb-0">{parrafo}</p>
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="acepto" value="si" className="mt-1" aria-invalid={Boolean(estado.errores?.acepto)} aria-describedby="acepto-error" />
            <span>Leí el aviso y quiero que ECO audite mis obras.</span>
          </label>
          <MensajeCampo id="acepto-error" error={estado.errores?.acepto} />
          <button type="submit" disabled={enviando} className={`${CLASE_BOTON} self-start`}>
            {enviando ? "Activando…" : "Activar auditoría"}
          </button>
        </>
      )}
    </form>
  );
}
