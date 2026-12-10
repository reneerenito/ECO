// Validación del perfil del creador. Columnas editables (grant de P1 en 20261201000200_rls.sql):
// nombre, bio, rss_url, regla_por_defecto, precio_por_defecto.
import { esRegla, leerPrecio, type Regla, type ResultadoValidacion } from "./obras";

export interface EntradaPerfil {
  nombre: string;
  bio: string;
  rss_url: string;
  regla_por_defecto: string;
  precio_por_defecto: string;
}

export interface CambiosPerfil {
  nombre: string;
  bio: string | null;
  rss_url: string | null;
  regla_por_defecto: Regla;
  precio_por_defecto: number;
}

/** Solo URLs http(s) completas: n8n descargará el feed desde aquí. */
export function urlFeedValida(texto: string): boolean {
  try {
    const url = new URL(texto);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function validarPerfil(e: EntradaPerfil): ResultadoValidacion<CambiosPerfil, keyof EntradaPerfil> {
  const errores: Partial<Record<keyof EntradaPerfil, string>> = {};

  const nombre = e.nombre.trim();
  if (!nombre) errores.nombre = "El nombre no puede quedar vacío.";
  else if (nombre.length > 120) errores.nombre = "Máximo 120 caracteres.";

  const bio = e.bio.trim();
  if (bio.length > 1000) errores.bio = "Máximo 1000 caracteres.";

  const rss = e.rss_url.trim();
  if (rss && !urlFeedValida(rss)) errores.rss_url = "Escribe la URL completa del feed (http:// o https://).";

  if (!esRegla(e.regla_por_defecto)) errores.regla_por_defecto = "Elige libre, de pago o prohibida.";

  // A diferencia de una obra, el precio por defecto se guarda aunque la regla no sea de pago
  // (columna con check >= 0); es el precio que tomarán las obras nuevas de pago.
  const precio = leerPrecio(e.precio_por_defecto);
  if (precio === null) {
    errores.precio_por_defecto = "Escribe un precio en USD con hasta 4 decimales (por ejemplo 0.02).";
  } else if (e.regla_por_defecto === "de_pago" && precio <= 0) {
    // Si no, /obras rechazaría las obras nuevas que lleguen por RSS sin precio propio.
    errores.precio_por_defecto = "Si tus obras nuevas serán de pago, el precio por defecto debe ser mayor que 0.";
  }

  if (Object.keys(errores).length > 0) return { ok: false, errores };
  return {
    ok: true,
    valor: {
      nombre,
      bio: bio || null,
      rss_url: rss || null,
      regla_por_defecto: e.regla_por_defecto as Regla,
      precio_por_defecto: precio as number,
    },
  };
}
