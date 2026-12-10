"use client";
import { Aviso, CLASE_BOTON, MensajeCampo } from "@/components/campo";
import { claseBoton } from "@/components/ui/boton";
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
          <p className="max-w-prose text-sm text-apagado">
            Si la desactivas, dejamos de consultar tus obras desde el siguiente lote y retiramos sus marcas en la próxima
            siembra. Tus informes anteriores se conservan.
          </p>
          <button type="submit" disabled={enviando} className={`${claseBoton("secundario")} self-start`}>
            {enviando ? "Desactivando…" : "Desactivar auditoría"}
          </button>
        </>
      ) : (
        <>
          <input type="hidden" name="accion" value="activar" />
          <div className="rounded-panel border border-alerta/40 bg-alerta/[0.06] text-sm text-tinta">
            <div className="flex flex-wrap items-center gap-2 border-b border-alerta/25 px-4 py-3">
              <p className="inline-flex items-center rounded-control bg-alerta px-2 py-0.5 text-xs font-semibold text-white">{AVISO_BORRADOR}</p>
              <h3 className="font-semibold">Aviso al activar la auditoría</h3>
            </div>
            <div className="flex max-w-prose flex-col gap-2 px-4 py-3 leading-relaxed">
              {AVISO_CONSENTIMIENTO.map((parrafo) => (
                <p key={parrafo}>{parrafo}</p>
              ))}
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-control border border-linea bg-superficie p-3 text-sm transition-colors hover:border-apagado/50 has-[:checked]:border-sello has-[:checked]:bg-sello/[0.04]">
            <input type="checkbox" name="acepto" value="si" className="mt-0.5 size-4 shrink-0 accent-sello" aria-invalid={Boolean(estado.errores?.acepto)} aria-describedby="acepto-error" />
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
