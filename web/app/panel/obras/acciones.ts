"use server";
// Server Actions de obras. Escriben con la sesión del creador (llave publishable + JWT): la RLS solo
// deja cambiar sus obras y solo las columnas concedidas, y el trigger de P1 solo permite
// lista <-> retirada. Las validaciones de aquí son para dar mensajes claros; la base decide.
import { revalidatePath } from "next/cache";
import { mensajeErrorBd } from "@/lib/errores-bd";
import { esEstado, esUuid, transicionPermitida, validarCambiosObra } from "@/lib/obras";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { campo } from "@/lib/validacion";

export interface EstadoAccion {
  ok?: boolean;
  mensaje?: string;
  error?: string;
  errores?: Partial<Record<string, string>>;
}

const SIN_SESION = "Tu sesión expiró. Vuelve a iniciar sesión.";
const NO_ENCONTRADA = "No encontramos esa obra en tu cuenta.";

async function clienteConSesion() {
  const supabase = await crearClienteServidor();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ? supabase : null;
}

export async function guardarObra(_previo: EstadoAccion, datos: FormData): Promise<EstadoAccion> {
  const id = campo(datos, "id");
  if (!esUuid(id)) return { error: NO_ENCONTRADA };

  const validacion = validarCambiosObra({
    titulo: campo(datos, "titulo"),
    regla: campo(datos, "regla"),
    precio: campo(datos, "precio"),
    tema: campo(datos, "tema"),
    idioma: campo(datos, "idioma"),
  });
  if (!validacion.ok) return { errores: validacion.errores };

  const supabase = await clienteConSesion();
  if (!supabase) return { error: SIN_SESION };

  // .select("id") devuelve las filas cambiadas: 0 filas = la obra no existe o no es suya (RLS).
  const { data, error } = await supabase.from("obras").update(validacion.valor).eq("id", id).select("id");
  if (error) return { error: mensajeErrorBd(error) };
  if (!data || data.length === 0) return { error: NO_ENCONTRADA };

  revalidatePath("/panel/obras");
  revalidatePath(`/panel/obras/${id}`);
  return { ok: true, mensaje: "Cambios guardados." };
}

export async function cambiarEstado(_previo: EstadoAccion, datos: FormData): Promise<EstadoAccion> {
  const id = campo(datos, "id");
  const nueva = campo(datos, "estado");
  if (!esUuid(id) || !esEstado(nueva)) return { error: NO_ENCONTRADA };

  const supabase = await clienteConSesion();
  if (!supabase) return { error: SIN_SESION };

  const { data: obra, error: errorLectura } = await supabase.from("obras").select("estado").eq("id", id).maybeSingle();
  if (errorLectura) return { error: mensajeErrorBd(errorLectura) };
  if (!obra) return { error: NO_ENCONTRADA };
  if (!transicionPermitida(obra.estado, nueva)) {
    return { error: "Solo puedes retirar una obra publicada o volver a publicar una retirada." };
  }

  const { data, error } = await supabase.from("obras").update({ estado: nueva }).eq("id", id).select("id");
  if (error) return { error: mensajeErrorBd(error) };
  if (!data || data.length === 0) return { error: NO_ENCONTRADA };

  revalidatePath("/panel/obras");
  revalidatePath(`/panel/obras/${id}`);
  return {
    ok: true,
    mensaje: nueva === "retirada" ? "Obra retirada: ninguna IA podrá consultarla." : "Obra publicada de nuevo.",
  };
}
