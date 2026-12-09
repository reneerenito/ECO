"use server";
import { revalidatePath } from "next/cache";
import { mensajeErrorBd } from "@/lib/errores-bd";
import { validarPerfil } from "@/lib/perfil";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { obtenerTitular } from "@/lib/titular";
import { campo } from "@/lib/validacion";
import type { EstadoAccion } from "../obras/acciones";

export async function guardarPerfil(_previo: EstadoAccion, datos: FormData): Promise<EstadoAccion> {
  const validacion = validarPerfil({
    nombre: campo(datos, "nombre"),
    bio: campo(datos, "bio"),
    rss_url: campo(datos, "rss_url"),
    regla_por_defecto: campo(datos, "regla_por_defecto"),
    precio_por_defecto: campo(datos, "precio_por_defecto"),
  });
  if (!validacion.ok) return { errores: validacion.errores };

  // El id sale de la sesión (obtenerTitular), nunca del formulario.
  const resultado = await obtenerTitular();
  if (resultado.estado !== "ok") return { error: "Tu sesión expiró. Vuelve a iniciar sesión." };

  const supabase = await crearClienteServidor();
  const { data, error } = await supabase
    .from("creadores")
    .update(validacion.valor)
    .eq("id", resultado.titular.id)
    .select("id");
  if (error) return { error: mensajeErrorBd(error) };
  if (!data || data.length === 0) return { error: "No pudimos guardar tu perfil." };

  revalidatePath("/panel", "layout");
  return { ok: true, mensaje: "Perfil guardado." };
}
