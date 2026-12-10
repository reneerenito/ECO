"use client";
import { Aviso, CLASE_BOTON, CLASE_ENTRADA, Campo, MensajeCampo } from "@/components/campo";
import { SelectorRegla } from "@/components/selector-regla";
import { useAccionFormulario } from "@/components/usar-accion";
import type { EstadoAccion } from "../obras/acciones";
import { guardarPerfil } from "./acciones";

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
    <form onSubmit={alEnviar} className="flex flex-col gap-5 rounded-lg border border-zinc-200 bg-white p-5" noValidate>
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      {estado.ok && <Aviso tipo="exito">{estado.mensaje}</Aviso>}

      <div className="text-sm">
        <span className="font-medium">Correo</span>
        <p className="text-zinc-600">
          {perfil.email ?? "—"} {perfil.verificado && <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-900">Verificado</span>}
        </p>
      </div>

      <Campo nombre="nombre" etiqueta="Nombre (aparece en la atribución: «Con aporte de …»)" valorInicial={perfil.nombre} error={estado.errores?.nombre} />

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Biografía (opcional)</span>
        <textarea name="bio" rows={3} defaultValue={perfil.bio ?? ""} className={CLASE_ENTRADA} aria-invalid={Boolean(estado.errores?.bio)} />
        <MensajeCampo id="bio-error" error={estado.errores?.bio} />
      </label>

      <Campo
        nombre="rss_url"
        etiqueta="Feed RSS de tu blog (opcional)"
        inputMode="url"
        requerido={false}
        valorInicial={perfil.rss_url ?? ""}
        error={estado.errores?.rss_url}
        ayuda="ECO revisa este feed periódicamente y registra tus artículos nuevos con la regla por defecto."
      />

      <div className="border-t border-zinc-200 pt-4">
        <h2 className="mb-3 font-semibold">Reglas por defecto para obras nuevas</h2>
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
        <p className="mt-2 text-xs text-zinc-500">Cambiar esto no modifica tus obras ya registradas.</p>
      </div>

      <button type="submit" disabled={enviando} className={`${CLASE_BOTON} self-start`}>
        {enviando ? "Guardando…" : "Guardar perfil"}
      </button>
    </form>
  );
}
