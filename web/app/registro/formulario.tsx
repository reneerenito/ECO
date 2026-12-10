"use client";
import Link from "next/link";
import { useActionState } from "react";
import { registrar, type EstadoFormulario } from "@/app/auth/acciones";
import { Aviso, Campo } from "@/components/campo";
import { claseBoton } from "@/components/ui/boton";
import { IconoExito } from "@/components/ui/iconos";
import { LONGITUD_MINIMA_CONTRASENA } from "@/lib/validacion";

export function FormularioRegistro() {
  const [estado, accion, enviando] = useActionState<EstadoFormulario, FormData>(registrar, {});

  if (estado.revisarCorreo) {
    return (
      <div role="status" className="flex flex-col gap-4 rounded-panel border border-sello/25 bg-superficie p-6">
        <IconoExito className="size-7 text-sello" />
        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">Revisa tu correo</p>
          <p className="text-sm text-apagado">
            Si <strong className="font-medium text-tinta">{estado.email}</strong> no tenía cuenta, te enviamos un enlace de
            confirmación. Ábrelo en este mismo navegador para entrar a tu panel.
          </p>
        </div>
      </div>
    );
  }

  return (
    <form action={accion} className="flex flex-col gap-5" noValidate>
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <Campo nombre="nombre" etiqueta="Nombre (como firmas tus obras)" autoComplete="name" error={estado.errores?.nombre} />
      <Campo nombre="email" etiqueta="Correo" tipo="email" autoComplete="email" valorInicial={estado.email} error={estado.errores?.email} />
      <Campo
        nombre="contrasena"
        etiqueta={`Contraseña (mínimo ${LONGITUD_MINIMA_CONTRASENA} caracteres)`}
        tipo="password"
        autoComplete="new-password"
        error={estado.errores?.contrasena}
      />
      <Campo nombre="confirmacion" etiqueta="Repite la contraseña" tipo="password" autoComplete="new-password" error={estado.errores?.confirmacion} />
      <button type="submit" disabled={enviando} className={`${claseBoton("principal")} mt-1 w-full`}>
        {enviando ? "Creando cuenta…" : "Crear cuenta"}
      </button>
      <p className="border-t border-linea pt-5 text-sm text-apagado">
        ¿Ya tienes cuenta?{" "}
        <Link href="/ingresar" className="font-medium text-sello underline underline-offset-2 hover:text-sello-hondo">
          Inicia sesión
        </Link>
      </p>
    </form>
  );
}
