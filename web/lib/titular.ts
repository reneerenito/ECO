// obtenerTitular(): identifica al creador ("titular") de la sesión actual.
//
// Regla de seguridad (contexto-para-p3.md §3 y §8.1): el creador NUNCA se identifica por un id que
// mande el navegador (URL, formulario). Se lee su fila de `creadores` con su propio JWT, y la RLS
// ("creador ve su perfil": user_id = auth.uid()) solo devuelve la suya.
import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { COLUMNAS_TITULAR } from "@/lib/columnas";
import { RUTA_INGRESAR } from "@/lib/rutas";
import { crearClienteServidor } from "@/lib/supabase/servidor";

export interface Titular {
  id: string;
  nombre: string;
  email: string | null;
}

export type ResultadoTitular =
  | { estado: "sin_sesion" }
  /** Hay sesión pero no hay fila en `creadores` (no debería pasar; ver README del panel). */
  | { estado: "sin_titular"; email: string | null }
  | { estado: "ok"; titular: Titular };

/**
 * `cache` de React evita repetir la consulta dentro de la MISMA petición (el layout y la página
 * pueden pedirlo los dos). No comparte nada entre peticiones ni entre usuarios.
 */
export const obtenerTitular = cache(async (): Promise<ResultadoTitular> => {
  const supabase = await crearClienteServidor();

  const { data: sesion } = await supabase.auth.getClaims();
  const claims = sesion?.claims;
  if (!claims?.sub) return { estado: "sin_sesion" };

  const { data, error } = await supabase
    .from("creadores")
    .select(COLUMNAS_TITULAR)
    .maybeSingle<Titular>();

  if (error) throw new Error(`No se pudo leer el titular: ${error.message}`);
  if (!data) return { estado: "sin_titular", email: typeof claims.email === "string" ? claims.email : null };
  return { estado: "ok", titular: data };
});

/** Para páginas del panel: devuelve el resultado o manda a /ingresar si no hay sesión. */
export async function requerirSesion(): Promise<Exclude<ResultadoTitular, { estado: "sin_sesion" }>> {
  const resultado = await obtenerTitular();
  if (resultado.estado === "sin_sesion") redirect(RUTA_INGRESAR);
  return resultado;
}

/** Para páginas que necesitan sí o sí al titular (Etapas 2-5). */
export async function requerirTitular(): Promise<Titular> {
  const resultado = await requerirSesion();
  if (resultado.estado !== "ok") redirect("/panel");
  return resultado.titular;
}
