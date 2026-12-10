"use client";
import { Aviso, CLASE_BOTON, CLASE_ENTRADA, Campo, MensajeCampo } from "@/components/campo";
import { SelectorRegla } from "@/components/selector-regla";
import { Insignia } from "@/components/ui/insignia";
import { useAccionFormulario } from "@/components/usar-accion";
import type { EstadoAccion } from "../obras/acciones";
import { guardarPerfil } from "./acciones";

/** Bloque del formulario: título y explicación a la izquierda (escritorio), campos a la derecha. */
function Seccion({ titulo, descripcion, children }: { titulo: string; descripcion: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-b border-linea px-5 py-6 last:border-0 sm:px-7 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-8">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{titulo}</h2>
        <p className="text-sm text-apagado">{descripcion}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}

export interface Perfil {
  id: string;
  nombre: string;
  email: string | null;
  bio: string | null;
  rss_url: string | null;
  regla_por_defecto: string;
  precio_por_defecto: number | string;
  verificado: boolean;
}

export function FormularioPerfil({ perfil }: { perfil: Perfil }) {
  const [estado, alEnviar, enviando] = useAccionFormulario<EstadoAccion>(guardarPerfil, {});
  return (
    <form onSubmit={alEnviar} className="flex flex-col rounded-panel border border-linea bg-superficie" noValidate>
      {(estado.error || estado.ok) && (
        <div className="px-5 pt-5 sm:px-7">
          {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
          {estado.ok && <Aviso tipo="exito">{estado.mensaje}</Aviso>}
        </div>
      )}

      <Seccion titulo="Tu firma" descripcion="Así apareces cuando una IA usa una de tus obras.">
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Correo</span>
          <p className="flex flex-wrap items-center gap-2 text-apagado">
            {perfil.email ?? "—"} {perfil.verificado && <Insignia tono="verde">Verificado</Insignia>}
          </p>
        </div>

        <Campo nombre="nombre" etiqueta="Nombre (aparece en la atribución: «Con aporte de …»)" valorInicial={perfil.nombre} error={estado.errores?.nombre} />

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Biografía (opcional)</span>
          <textarea name="bio" rows={3} defaultValue={perfil.bio ?? ""} className={`${CLASE_ENTRADA} leading-relaxed`} aria-invalid={Boolean(estado.errores?.bio)} />
          <MensajeCampo id="bio-error" error={estado.errores?.bio} />
        </label>
      </Seccion>

      <Seccion titulo="Tu blog" descripcion="Registra tus artículos nuevos sin subirlos uno por uno.">
        <Campo
          nombre="rss_url"
          etiqueta="Feed RSS de tu blog (opcional)"
          inputMode="url"
          requerido={false}
          valorInicial={perfil.rss_url ?? ""}
          error={estado.errores?.rss_url}
          ayuda="ECO revisa este feed periódicamente y registra tus artículos nuevos con la regla por defecto."
        />
      </Seccion>

      <Seccion titulo="Reglas por defecto para obras nuevas" descripcion="Cambiar esto no modifica tus obras ya registradas.">
        <SelectorRegla
          nombre="regla_por_defecto"
          nombrePrecio="precio_por_defecto"
          etiquetaPrecio="Precio por defecto por consulta (USD)"
          reglaInicial={perfil.regla_por_defecto}
          precioInicial={String(Number(perfil.precio_por_defecto))}
          precioSiempreVisible
          errorRegla={estado.errores?.regla_por_defecto}
          errorPrecio={estado.errores?.precio_por_defecto}
        />
      </Seccion>

      {/* Barra de guardado: queda pegada abajo mientras se recorre el formulario. */}
      <div className="sticky bottom-0 flex justify-end rounded-b-panel border-t border-linea bg-superficie/95 px-5 py-4 backdrop-blur-sm sm:px-7">
        <button type="submit" disabled={enviando} className={CLASE_BOTON}>
          {enviando ? "Guardando…" : "Guardar perfil"}
        </button>
      </div>
    </form>
  );
}
