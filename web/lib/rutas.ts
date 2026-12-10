// Rutas del panel y validación de redirecciones.
// Funciones puras (sin Next ni Supabase) para poder probarlas con Vitest.

export const RUTA_PANEL = "/panel";
export const RUTA_INGRESAR = "/ingresar";
export const RUTA_REGISTRO = "/registro";

/** Rutas que exigen sesión. Todo lo que cuelga de /panel es del creador. */
export function esRutaProtegida(pathname: string): boolean {
  return pathname === RUTA_PANEL || pathname.startsWith(`${RUTA_PANEL}/`);
}

/** Páginas de acceso: si ya hay sesión, no tiene sentido mostrarlas. */
export function esRutaDeAcceso(pathname: string): boolean {
  return pathname === RUTA_INGRESAR || pathname === RUTA_REGISTRO;
}

/**
 * Devuelve un destino interno seguro para redirigir después de iniciar sesión o de confirmar el
 * correo. Evita la "redirección abierta": si alguien manda un enlace con ?next=https://otro-sitio,
 * no debemos llevar al creador fuera de ECO.
 *
 * Solo se aceptan rutas relativas que empiecen con una sola "/" (ni "//host" ni "/\host", que los
 * navegadores interpretan como otro dominio) y sin caracteres de control.
 */
export function rutaSegura(destino: string | null | undefined, porDefecto: string = RUTA_PANEL): string {
  if (!destino || typeof destino !== "string") return porDefecto;
  if (!destino.startsWith("/")) return porDefecto;
  if (destino.startsWith("//") || destino.startsWith("/\\")) return porDefecto;
  if (/[\u0000-\u001f\u007f]/.test(destino)) return porDefecto;
  try {
    // Si al resolverla contra un origen ficticio cambia de origen, no es interna.
    const url = new URL(destino, "http://eco.invalido");
    if (url.origin !== "http://eco.invalido") return porDefecto;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return porDefecto;
  }
}
