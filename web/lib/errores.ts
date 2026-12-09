// Traducción de errores de Supabase Auth a mensajes en español para el creador.
// No se muestran mensajes crudos del servidor: pueden ser técnicos o revelar detalles internos.

export interface ErrorAuthLike {
  code?: string | null;
  message?: string | null;
  status?: number | null;
}

const MENSAJES: Record<string, string> = {
  invalid_credentials: "Correo o contraseña incorrectos.",
  email_not_confirmed: "Primero confirma tu correo: revisa tu bandeja de entrada.",
  user_already_exists: "Ya existe una cuenta con ese correo. Inicia sesión.",
  email_exists: "Ya existe una cuenta con ese correo. Inicia sesión.",
  weak_password: "La contraseña es demasiado débil. Usa al menos 8 caracteres.",
  over_email_send_rate_limit: "Se enviaron demasiados correos. Espera unos minutos e inténtalo de nuevo.",
  over_request_rate_limit: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
  signup_disabled: "El registro de cuentas nuevas está desactivado.",
  otp_expired: "El enlace de confirmación expiró o ya se usó. Inicia sesión o pide uno nuevo.",
  flow_state_not_found: "El enlace se abrió en otro navegador. Ábrelo en el mismo navegador donde te registraste.",
  bad_code_verifier: "El enlace se abrió en otro navegador. Ábrelo en el mismo navegador donde te registraste.",
  validation_failed: "Revisa los datos del formulario.",
};

export const MENSAJE_GENERICO = "No pudimos completar la operación. Inténtalo de nuevo.";

export function mensajeErrorAuth(error: ErrorAuthLike | null | undefined): string {
  if (!error) return MENSAJE_GENERICO;
  if (error.code && MENSAJES[error.code]) return MENSAJES[error.code];
  if (error.status === 429) return MENSAJES.over_request_rate_limit;
  return MENSAJE_GENERICO;
}

/** Códigos que llegan por la URL (?error=...) a /ingresar desde /auth/confirmar. */
const MENSAJES_URL: Record<string, string> = {
  enlace_invalido: "El enlace de confirmación no es válido o expiró. Inicia sesión o regístrate de nuevo.",
  sesion_expirada: "Tu sesión terminó. Vuelve a iniciar sesión.",
};

export function mensajeErrorUrl(codigo: string | null | undefined): string | null {
  if (!codigo) return null;
  return MENSAJES_URL[codigo] ?? MENSAJES_URL.enlace_invalido;
}
