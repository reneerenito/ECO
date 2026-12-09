// Cliente de Supabase para el servidor de Next (Server Components, Server Actions y Route Handlers).
// Se crea uno nuevo en cada petición: lleva la sesión del creador que hizo esa petición.
import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { entornoSupabase } from "./entorno";

export async function crearClienteServidor() {
  const { url, llavePublica } = entornoSupabase();
  const almacen = await cookies();

  return createServerClient(url, llavePublica, {
    cookies: {
      getAll() {
        return almacen.getAll();
      },
      setAll(cookiesParaGuardar) {
        try {
          cookiesParaGuardar.forEach(({ name, value, options }) => almacen.set(name, value, options));
        } catch {
          // Un Server Component no puede escribir cookies. No pasa nada: proxy.ts ya refrescó la
          // sesión antes de llegar aquí. Server Actions y Route Handlers sí pueden escribirlas.
        }
      },
    },
  });
}
