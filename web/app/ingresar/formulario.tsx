"use client";
import Link from "next/link";
import { useActionState } from "react";
import { ingresar, type EstadoFormulario } from "@/app/auth/acciones";
import { Aviso, Campo } from "@/components/campo";

export function FormularioIngreso({ next, aviso }: { next: string; aviso: string | null }) {
  const [estado, accion, enviando] = useActionState<EstadoFormulario, FormData>(ingresar, {});
  return (
    <form action={accion} className="flex flex-col gap-4" noValidate>
      {aviso && <Aviso tipo="error">{aviso}</Aviso>}
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <input type="hidden" name="next" value={next} />
      <Campo nombre="email" etiqueta="Correo" tipo="email" autoComplete="email" valorInicial={estado.email} error={estado.errores?.email} />
      <Campo nombre="contrasena" etiqueta="Contraseña" tipo="password" autoComplete="current-password" error={estado.errores?.contrasena} />
      <button
        type="submit"
        disabled={enviando}
        className="rounded-md bg-emerald-700 px-4 py-2 font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
      >
        {enviando ? "Entrando…" : "Iniciar sesión"}
      </button>
      <p className="text-sm text-zinc-600">
        ¿No tienes cuenta?{" "}
        <Link href="/registro" className="font-medium text-emerald-800 underline">
          Regístrate
        </Link>
      </p>
    </form>
  );
}
