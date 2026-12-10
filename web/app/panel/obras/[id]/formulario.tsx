"use client";
import { useActionState } from "react";
import { useAccionFormulario } from "@/components/usar-accion";
import { Aviso, CLASE_BOTON, Campo } from "@/components/campo";
import { SelectorRegla } from "@/components/selector-regla";
import type { Obra } from "@/lib/obras";
import { cambiarEstado, guardarObra, type EstadoAccion } from "../acciones";

export function FormularioObra({ obra, editable }: { obra: Obra; editable: boolean }) {
  const [estado, alEnviar, enviando] = useAccionFormulario<EstadoAccion>(guardarObra, {});
  const precio = Number(obra.precio_por_consulta) > 0 ? String(Number(obra.precio_por_consulta)) : "";
  return (
    <form onSubmit={alEnviar} className="flex flex-col gap-4" noValidate>
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      {estado.ok && <Aviso tipo="exito">{estado.mensaje}</Aviso>}
      <input type="hidden" name="id" value={obra.id} />
      <Campo nombre="titulo" etiqueta="Título" valorInicial={obra.titulo} error={estado.errores?.titulo} deshabilitado={!editable} />
      <SelectorRegla
        reglaInicial={obra.regla}
        precioInicial={precio}
        deshabilitado={!editable}
        errorRegla={estado.errores?.regla}
        errorPrecio={estado.errores?.precio}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo nombre="tema" etiqueta="Tema (opcional)" valorInicial={obra.tema ?? ""} requerido={false} error={estado.errores?.tema} deshabilitado={!editable} />
        <Campo nombre="idioma" etiqueta="Idioma" valorInicial={obra.idioma} error={estado.errores?.idioma} deshabilitado={!editable} ayuda="Código como es, en o pt-BR." />
      </div>
      {editable && (
        <button type="submit" disabled={enviando} className={`${CLASE_BOTON} self-start`}>
          {enviando ? "Guardando…" : "Guardar cambios"}
        </button>
      )}
    </form>
  );
}

export function BotonEstado({ id, nueva, etiqueta }: { id: string; nueva: string; etiqueta: string }) {
  const [estado, accion, enviando] = useActionState<EstadoAccion, FormData>(cambiarEstado, {});
  return (
    <form
      action={accion}
      onSubmit={(e) => {
        if (nueva === "retirada" && !window.confirm("¿Retirar esta obra? Ninguna IA podrá consultarla hasta que la vuelvas a publicar.")) {
          e.preventDefault();
        }
      }}
      className="flex flex-col gap-2"
    >
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      {estado.ok && <Aviso tipo="exito">{estado.mensaje}</Aviso>}
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="estado" value={nueva} />
      <button
        type="submit"
        disabled={enviando}
        className={
          nueva === "retirada"
            ? "rounded-md border border-red-300 px-4 py-2 font-medium text-red-800 hover:bg-red-50 disabled:opacity-60"
            : CLASE_BOTON
        }
      >
        {enviando ? "Guardando…" : etiqueta}
      </button>
    </form>
  );
}
