// Proxy de Next 16 (antes "middleware"): corre antes de cada página.
//  1. Refresca la sesión de Supabase si el token venció.
//  2. Si no hay sesión y la ruta es /panel/..., manda a /ingresar?next=...
//  3. Si ya hay sesión y la ruta es /ingresar o /registro, manda a /panel.
// Es la primera barrera; el layout de /panel vuelve a comprobar al titular (defensa en profundidad).
import type { NextRequest } from "next/server";
import { actualizarSesion } from "@/lib/supabase/sesion";

export async function proxy(request: NextRequest) {
  return actualizarSesion(request);
}

export const config = {
  matcher: [
    // Todo salvo archivos estáticos, imágenes optimizadas y el favicon.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
