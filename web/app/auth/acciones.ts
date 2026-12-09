"use server";
// Server Actions de acceso. Corren en el servidor de Next: la contraseña viaja del navegador a
// nuestro servidor y de ahí a Supabase Auth, y la sesión queda en cookies httpOnly gestionadas por
// @supabase/ssr. Next protege las Server Actions contra CSRF comparando el Origin de la petición.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { mensajeErrorAuth } from "@/lib/errores";
import { RUTA_INGRESAR, rutaSegura } from "@/lib/rutas";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { campo, type Errores, sinErrores, validarIngreso, validarRegistro } from "@/lib/validacion";

export interface EstadoFormulario {
  error?: string;
  errores?: Errores<string>;
  /** Registro aceptado, pero falta confirmar el correo. */
  revisarCorreo?: boolean;
  email?: string;
}

/** Origen (protocolo + host) desde el que se abrió el panel, para armar el enlace del correo. */
async function origenDeLaPeticion(): Promise<string> {
  const h = await headers();
  const origen = h.get("origin");
  if (origen) return origen;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${protocolo}://${host}`;
}

export async function registrar(_previo: EstadoFormulario, datos: FormData): Promise<EstadoFormulario> {
  const entrada = {
    nombre: campo(datos, "nombre"),
    email: campo(datos, "email"),
    contrasena: campo(datos, "contrasena"),
    confirmacion: campo(datos, "confirmacion"),
  };
  const errores = validarRegistro(entrada);
  if (!sinErrores(errores)) return { errores, email: entrada.email };

  const supabase = await crearClienteServidor();
  const email = entrada.email.trim().toLowerCase();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: entrada.contrasena,
    options: {
      // El trigger alta_creador usa raw_user_meta_data->>'nombre' para el nombre del creador.
      data: { nombre: entrada.nombre.trim() },
      emailRedirectTo: `${await origenDeLaPeticion()}/auth/confirmar?next=/panel`,
    },
  });
  if (error) return { error: mensajeErrorAuth(error), email };

  // Con "Confirm email" desactivado (Supabase local) Auth devuelve sesión de inmediato.
  if (data.session) redirect("/panel");

  // Con "Confirm email" activado (nube) no hay sesión hasta confirmar. Si el correo ya existía,
  // Supabase responde igual a propósito (no revela qué correos están registrados).
  return { revisarCorreo: true, email };
}

export async function ingresar(_previo: EstadoFormulario, datos: FormData): Promise<EstadoFormulario> {
  const entrada = { email: campo(datos, "email"), contrasena: campo(datos, "contrasena") };
  const errores = validarIngreso(entrada);
  if (!sinErrores(errores)) return { errores, email: entrada.email };

  const supabase = await crearClienteServidor();
  const { error } = await supabase.auth.signInWithPassword({
    email: entrada.email.trim().toLowerCase(),
    password: entrada.contrasena,
  });
  if (error) return { error: mensajeErrorAuth(error), email: entrada.email };

  redirect(rutaSegura(campo(datos, "next")));
}

export async function salir(): Promise<void> {
  const supabase = await crearClienteServidor();
  // scope "local": cierra la sesión de este navegador, no las de otros dispositivos.
  await supabase.auth.signOut({ scope: "local" });
  redirect(RUTA_INGRESAR);
}
