"use client";
import Link from "next/link";
import { useActionState } from "react";
import { ingresar, type EstadoFormulario } from "@/app/auth/acciones";
import { Aviso, Campo } from "@/components/campo";
import { claseBoton } from "@/components/ui/boton";

export function FormularioIngreso({ next, aviso }: { next: string; aviso: string | null }) {
  const [estado, accion, enviando] = useActionState<EstadoFormulario, FormData>(ingresar, {});
  return (
    <form action={accion} className="flex flex-col gap-5" noValidate>
      {aviso && <Aviso tipo="error">{aviso}</Aviso>}
      {estado.error && <Aviso tipo="error">{estado.error}</Aviso>}
      <input type="hidden" name="next" value={next} />
      <Campo nombre="email" etiqueta="Correo" tipo="email" autoComplete="email" valorInicial={estado.email} error={estado.errores?.email} />
      <Campo nombre="contrasena" etiqueta="Contraseña" tipo="password" autoComplete="current-password" error={estado.errores?.contrasena} />
      <button type="submit" disabled={enviando} className={`${claseBoton("principal")} mt-1 w-full`}>
        {enviando ? "Entrando…" : "Iniciar sesión"}
      </button>
      <p className="border-t border-linea pt-5 text-sm text-apagado">
        ¿No tienes cuenta?{" "}
        <Link href="/registro" className="font-medium text-sello underline underline-offset-2 hover:text-sello-hondo">
          Regístrate
        </Link>
      </p>
    </form>
  );
}
