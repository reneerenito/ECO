// Arma la petición a POST /functions/v1/obras (Edge Function de P1) desde el formulario del panel.
// Función pura para poder probarla. Con el JWT del creador, /obras toma el creador de la sesión:
// por eso aquí NUNCA se incluye creador_id.
import { precioSegunRegla, esRegla } from "./obras";

export const TAMANO_MAXIMO = 20 * 1024 * 1024; // 20 MB, igual que /obras y el bucket
export const MODOS = ["archivo", "texto", "url"] as const;
export type ModoIngesta = (typeof MODOS)[number];

export interface EntradaIngesta {
  modo: ModoIngesta;
  titulo: string;
  regla: string;
  precio: string;
  tema: string;
  idioma: string;
  contenido: string;
  url: string;
  archivo: { name: string; size: number } | null;
}

export type CuerpoIngesta =
  | { tipo: "multipart"; campos: Record<string, string> }
  | { tipo: "json"; cuerpo: Record<string, string | number> };

export function prepararIngesta(
  e: EntradaIngesta,
): { ok: true; peticion: CuerpoIngesta } | { ok: false; errores: Partial<Record<keyof EntradaIngesta, string>> } {
  const errores: Partial<Record<keyof EntradaIngesta, string>> = {};
  const titulo = e.titulo.trim();
  // Con archivo, /obras puede tomar el título del nombre del archivo.
  if (!titulo && e.modo !== "archivo") errores.titulo = "Escribe un título.";
  if (titulo.length > 300) errores.titulo = "Máximo 300 caracteres.";

  let precio = 0;
  if (!esRegla(e.regla)) errores.regla = "Elige libre, de pago o prohibida.";
  else {
    const r = precioSegunRegla(e.regla, e.precio);
    if (r.ok) precio = r.precio;
    else errores.precio = r.error;
  }

  if (e.modo === "archivo") {
    if (!e.archivo || e.archivo.size === 0) errores.archivo = "Elige un archivo.";
    else if (e.archivo.size > TAMANO_MAXIMO) errores.archivo = "El archivo supera 20 MB.";
  } else if (e.modo === "texto") {
    if (!e.contenido.trim()) errores.contenido = "Pega el texto de tu obra.";
  } else {
    try {
      const u = new URL(e.url.trim());
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    } catch {
      errores.url = "Escribe una URL completa (https://…).";
    }
  }
  if (Object.keys(errores).length > 0) return { ok: false, errores };

  const comunes: Record<string, string> = { regla: e.regla, idioma: e.idioma.trim() || "es" };
  if (titulo) comunes.titulo = titulo;
  if (e.tema.trim()) comunes.tema = e.tema.trim();
  if (e.regla === "de_pago") comunes.precio_por_consulta = String(precio);

  if (e.modo === "archivo") return { ok: true, peticion: { tipo: "multipart", campos: comunes } };
  return {
    ok: true,
    peticion: {
      tipo: "json",
      cuerpo: e.modo === "texto" ? { ...comunes, contenido: e.contenido } : { ...comunes, url: e.url.trim() },
    },
  };
}
