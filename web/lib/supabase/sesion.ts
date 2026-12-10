// Refresco de sesión y protección de rutas. Lo llama proxy.ts en cada petición, ANTES de renderizar.
//
// Por qué aquí: el access token de Supabase dura poco (1 h). Cuando vence, el cliente lo renueva
// con el refresh token y hay que escribir las cookies nuevas en la RESPUESTA. Un Server Component
// no puede escribir cookies; el proxy sí.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { esRutaDeAcceso, esRutaProtegida, RUTA_INGRESAR, RUTA_PANEL } from "@/lib/rutas";
import { entornoSupabase } from "./entorno";

export async function actualizarSesion(request: NextRequest): Promise<NextResponse> {
  const { url, llavePublica } = entornoSupabase();
  let respuesta = NextResponse.next({ request });

  const supabase = createServerClient(url, llavePublica, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesParaGuardar, encabezados) {
        // Las cookies nuevas se copian a la petición (para el render de esta misma petición) y a
        // la respuesta (para el navegador).
        cookiesParaGuardar.forEach(({ name, value }) => request.cookies.set(name, value));
        respuesta = NextResponse.next({ request });
        cookiesParaGuardar.forEach(({ name, value, options }) => respuesta.cookies.set(name, value, options));
        // Encabezados anti-caché: una respuesta con cookies de sesión nunca debe guardarse en un CDN.
        Object.entries(encabezados).forEach(([clave, valor]) => respuesta.headers.set(clave, valor));
      },
    },
  });

  // getClaims() valida el JWT (firma y vencimiento) y, si hace falta, lo renueva. No usar
  // getSession() para decidir permisos: solo lee la cookie sin verificarla.
  const { data } = await supabase.auth.getClaims();
  const conSesion = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!conSesion && esRutaProtegida(pathname)) {
    const destino = request.nextUrl.clone();
    destino.pathname = RUTA_INGRESAR;
    destino.search = "";
    destino.searchParams.set("next", `${pathname}${search}`);
    return redirigirConCookies(destino, respuesta);
  }

  if (conSesion && esRutaDeAcceso(pathname)) {
    const destino = request.nextUrl.clone();
    destino.pathname = RUTA_PANEL;
    destino.search = "";
    return redirigirConCookies(destino, respuesta);
  }

  return respuesta;
}

/** Una redirección debe conservar las cookies que el refresco acaba de escribir. */
function redirigirConCookies(destino: URL, origen: NextResponse): NextResponse {
  const redireccion = NextResponse.redirect(destino);
  origen.cookies.getAll().forEach((c) => redireccion.cookies.set(c));
  origen.headers.forEach((valor, clave) => {
    if (clave.toLowerCase() === "cache-control" || clave.toLowerCase() === "expires" || clave.toLowerCase() === "pragma") {
      redireccion.headers.set(clave, valor);
    }
  });
  return redireccion;
}
