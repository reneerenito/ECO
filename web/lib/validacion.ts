// Validación de formularios de acceso. Es una primera barrera para dar mensajes claros;
// Supabase Auth vuelve a validar en el servidor.

export const LONGITUD_MINIMA_CONTRASENA = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Errores<K extends string> = Partial<Record<K, string>>;

export interface DatosRegistro {
  nombre: string;
  email: string;
  contrasena: string;
  confirmacion: string;
}

export interface DatosIngreso {
  email: string;
  contrasena: string;
}

/** Lee un campo de texto de un FormData sin confiar en su tipo. */
export function campo(datos: FormData, nombre: string): string {
  const valor = datos.get(nombre);
  return typeof valor === "string" ? valor : "";
}

export function validarRegistro(d: DatosRegistro): Errores<keyof DatosRegistro> {
  const errores: Errores<keyof DatosRegistro> = {};
  const nombre = d.nombre.trim();
  if (!nombre) errores.nombre = "Escribe tu nombre o el nombre con el que firmas tus obras.";
  else if (nombre.length > 120) errores.nombre = "El nombre no puede pasar de 120 caracteres.";

  if (!EMAIL.test(d.email.trim())) errores.email = "Escribe un correo válido.";

  if (d.contrasena.length < LONGITUD_MINIMA_CONTRASENA) {
    errores.contrasena = `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
  } else if (d.contrasena.length > 72) {
    errores.contrasena = "La contraseña no puede pasar de 72 caracteres.";
  }
  if (d.confirmacion !== d.contrasena) errores.confirmacion = "Las contraseñas no coinciden.";
  return errores;
}

export function validarIngreso(d: DatosIngreso): Errores<keyof DatosIngreso> {
  const errores: Errores<keyof DatosIngreso> = {};
  if (!EMAIL.test(d.email.trim())) errores.email = "Escribe un correo válido.";
  if (!d.contrasena) errores.contrasena = "Escribe tu contraseña.";
  return errores;
}

export function sinErrores(errores: Record<string, string | undefined>): boolean {
  return Object.values(errores).every((e) => !e);
}
