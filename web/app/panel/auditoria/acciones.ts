"use server";
import { revalidatePath } from "next/cache";
import { COLUMNAS_AUDITORIA_PREFERENCIAS } from "@/lib/columnas";
import { mensajeErrorBd } from "@/lib/errores-bd";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { obtenerTitular } from "@/lib/titular";
import { campo } from "@/lib/validacion";
import type { EstadoAccion } from "../obras/acciones";

/**
 * Activa o desactiva la auditoría (consentimiento del titular) en auditoria_preferencias.
 * Contrato de P4: informe-contrato.md §8. Solo se escribe `creador_id` (de la sesión, nunca del
 * formulario) y `auditoria_activa`; RLS impide tocar la fila de otro titular.
 */
export async function cambiarConsentimiento(_previo: EstadoAccion, datos: FormData): Promise<EstadoAccion> {
  const accion = campo(datos, "accion");
  if (accion !== "activar" && accion !== "desactivar") return { error: "Acción no válida." };
  const activar = accion === "activar";

  // Activar exige haber leído el aviso (privacidad.md §7). Desactivar no pide nada.
  if (activar && datos.get("acepto") !== "si") {
    return { errores: { acepto: "Para activar la auditoría tienes que confirmar que leíste el aviso." } };
  }

  const resultado = await obtenerTitular();
  if (resultado.estado !== "ok") return { error: "Tu sesión expiró. Vuelve a iniciar sesión." };

  const supabase = await crearClienteServidor();
  const { error } = await supabase
    .from("auditoria_preferencias")
    .upsert({ creador_id: resultado.titular.id, auditoria_activa: activar }, { onConflict: "creador_id" })
    .select(COLUMNAS_AUDITORIA_PREFERENCIAS)
    .single();
  if (error) return { error: mensajeErrorBd(error) };

  revalidatePath("/panel/auditoria");
  return {
    ok: true,
    mensaje: activar
      ? "Auditoría activada. Tus obras elegibles recibirán su marca en las próximas horas y entrarán en la próxima corrida mensual."
      : "Auditoría desactivada. Dejamos de consultar tus obras y retiraremos las marcas en la próxima siembra.",
  };
}
