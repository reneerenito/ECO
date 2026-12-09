"use client";
import Link from "next/link";
import { useActionState } from "react";
import { registrar, type EstadoFormulario } from "@/app/auth/acciones";
import { Aviso, Campo } from "@/components/campo";
import { LONGITUD_MINIMA_CONTRASENA } from "@/lib/validacion";

export function FormularioRegistro() {
  const [estado, accion, enviando] = useActionState<EstadoFormulario, FormData>(registrar, {});

  if (estado.revisarCorreo) {
    return (
      <Aviso tipo="exito">
        <p className="font-medium">Revisa tu correo</p>
        <p>
          Si <strong>{estado.email}</strong> no tenía cuenta, te enviamos un enlace de confirmación. Ábrelo en este
          mismo navegador para entrar a tu panel.
        </p>
      </Aviso>
    );
  }

  return (
    <form action={accion} className="flex flex-col gap-4" noValidate>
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
      <button
        type="submit"
        disabled={enviando}
        className="rounded-md bg-emerald-700 px-4 py-2 font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
      >
        {enviando ? "Creando cuenta…" : "Crear cuenta"}
      </button>
      <p className="text-sm text-zinc-600">
        ¿Ya tienes cuenta?{" "}
        <Link href="/ingresar" className="font-medium text-emerald-800 underline">
          Inicia sesión
        </Link>
      </p>
    </form>
  );
}
