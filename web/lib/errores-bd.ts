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
 * Caso delicado: /obras guarda la obra ("procesando") ANTES de fragmentarla y calcular embeddings.
 * Si la función se corta a mitad (límite de CPU: WorkerResourceExhausted), la pasarela responde un
 * 5xx genérico SIN nuestro formato de error, pero la obra ya quedó registrada. No hay que decir
 * "no pudimos registrarla": eso invita a subirla otra vez, y entonces sale "duplicada".
 */
export function interpretarFalloIngesta(
  status: number | null | undefined,
  cuerpo: { error?: { codigo?: string }; obra_id?: string } | null | undefined,
): FalloIngesta {
  const codigo = cuerpo?.error?.codigo;
  const obraId = typeof cuerpo?.obra_id === "string" ? cuerpo.obra_id : undefined;

  if (codigo === "obra_duplicada") {
    return { mensaje: "Esta obra ya está registrada en tu cuenta.", obraId };
  }
  if (codigo === "fragmentacion") {
    return {
      mensaje: "La obra se registró, pero falló su procesamiento y no se puede consultar. Avisa al equipo de ECO.",
      obraId,
    };
  }
  if (codigo) return { mensaje: mensajeErrorIngesta(codigo) };
  if (status !== null && status !== undefined && status >= 500) {
    return {
      mensaje:
        "El servidor no terminó de procesar la obra (se quedó sin recursos). Es posible que haya quedado registrada en estado «Procesando»: revisa tus obras antes de subirla otra vez y avisa al equipo de ECO.",
      revisarObras: true,
    };
  }
  return { mensaje: mensajeErrorIngesta(undefined) };
}
