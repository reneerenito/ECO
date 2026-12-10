// Errores de la base (PostgREST / Postgres) y de la Edge Function /obras, en español.
// Nunca se muestra el mensaje crudo: puede traer detalles internos.

export interface ErrorBdLike {
  code?: string | null;
  message?: string | null;
}

export const MENSAJE_BD_GENERICO = "No pudimos guardar los cambios. Inténtalo de nuevo.";

export function mensajeErrorBd(error: ErrorBdLike | null | undefined): string {
  switch (error?.code) {
    case "42501": // permiso o trigger obras_transiciones_estado
      return "No tienes permiso para hacer ese cambio. Solo puedes retirar una obra publicada o volver a publicar una retirada.";
    case "23514": // check (por ejemplo obra_de_pago_con_precio)
      return "Los datos no cumplen las reglas: una obra de pago necesita precio mayor que 0.";
    case "22P02":
    case "22003":
      return "Algún valor no tiene el formato correcto.";
    case "PGRST116":
      return "No encontramos esa obra en tu cuenta.";
    default:
      return MENSAJE_BD_GENERICO;
  }
}

/** Códigos de error de POST /obras (supabase/functions/obras/index.ts, P1). */
const MENSAJES_INGESTA: Record<string, string> = {
  obra_duplicada: "Esta obra ya está registrada en tu cuenta.",
  sin_contenido: "Sube un archivo, pega el texto o escribe una URL.",
  falta_titulo: "Escribe un título.",
  regla_invalida: "Elige una regla válida.",
  precio_invalido: "Una obra de pago necesita un precio mayor que 0.",
  muy_grande: "El archivo supera 20 MB.",
  formato_no_soportado: "Ese formato de archivo no se puede procesar. Usa PDF, Word, Markdown, texto o HTML.",
  no_se_pudo_leer: "No pudimos leer el archivo. Revisa que no esté dañado o protegido.",
  url_inaccesible: "No pudimos descargar esa URL. Revisa que sea pública.",
  url_invalida: "Escribe una URL completa que empiece con http:// o https://.",
  url_no_soportada:
    "No se pueden registrar obras desde ese sitio (redes sociales o plataformas de video): su página no trae el contenido de la obra. Usa la URL de un artículo público o sube el archivo.",
  jwt_invalido: "Tu sesión expiró. Vuelve a iniciar sesión.",
  sin_autenticacion: "Tu sesión expiró. Vuelve a iniciar sesión.",
  sin_perfil: "Tu cuenta todavía no tiene perfil de creador.",
  creador_ajeno: "No puedes registrar obras a nombre de otro creador.",
};

export function mensajeErrorIngesta(codigo: string | null | undefined): string {
  if (codigo && MENSAJES_INGESTA[codigo]) return MENSAJES_INGESTA[codigo];
  return "No pudimos registrar la obra. Inténtalo de nuevo.";
}

export interface FalloIngesta {
  mensaje: string;
  /** La obra ya existe en la cuenta (duplicada o registrada a medias): enlazar a ella. */
  obraId?: string;
  /** La obra pudo quedar registrada sin terminar de procesarse: enlazar a la lista. */
  revisarObras?: boolean;
}

/**
 * Interpreta una respuesta fallida de POST /obras.
 *
 * /obras guarda la obra ("procesando") antes de fragmentarla. Si la función se corta a mitad, la
 * pasarela responde un 5xx genérico SIN nuestro formato de error, y la obra pudo quedar registrada.
 * Desde la migración 20261211000300 (P1), volver a subir una obra en "error" o atascada (más de
 * MINUTOS_ATASCADA en "procesando") reemplaza el registro fallido en lugar de dar "duplicada".
 */
export function interpretarFalloIngesta(
  status: number | null | undefined,
  cuerpo: { error?: { codigo?: string; mensaje?: string; obra_id?: unknown } } | null | undefined,
): FalloIngesta {
  const codigo = cuerpo?.error?.codigo;
  // _shared/http.ts de P1 pone los datos extra DENTRO de `error`: { error: { codigo, mensaje, obra_id } }.
  const obraId = typeof cuerpo?.error?.obra_id === "string" ? cuerpo.error.obra_id : undefined;

  if (codigo === "obra_duplicada") {
    return { mensaje: "Esta obra ya está registrada en tu cuenta.", obraId };
  }
  if (codigo === "fragmentacion") {
    return {
      mensaje: "La obra se registró, pero falló su procesamiento y no se puede consultar. Puedes volver a subirla: ECO reemplaza el registro con error.",
      obraId,
    };
  }
  if (codigo) return { mensaje: mensajeErrorIngesta(codigo) };
  if (status !== null && status !== undefined && status >= 500) {
    return {
      mensaje:
        "El servidor no terminó de procesar la obra. Es posible que haya quedado registrada: revisa tus obras. Si aparece con error, o lleva más de 10 minutos en «Procesando», vuelve a subirla y ECO reemplazará ese registro.",
      revisarObras: true,
    };
  }
  return { mensaje: mensajeErrorIngesta(undefined) };
}
