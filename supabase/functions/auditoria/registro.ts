// Registro estructurado con lista permitida de campos y filtros (design §14).
// Nunca escribe secretos ni correos.

export const CAMPOS_PERMITIDOS = [
  "ts",
  "nivel",
  "evento",
  "corrida_id",
  "lote_id",
  "fase",
  "modelo_id",
  "proveedor",
  "sondeo_id",
  "obra_id",
  "creador_id",
  "estado",
  "tipo_error",
  "http_status",
  "latencia_ms",
  "reintentos",
  "costo_usd",
  "pendientes",
  "conteo",
  "duracion_ms",
  "idioma",
  "respaldo_idioma",
  "version",
];

export const LARGO_MAXIMO_TEXTO = 100;

export type NivelRegistro = "debug" | "info" | "aviso" | "error";
export type ValorRegistro = string | number | boolean | null;
export type SalidaRegistro = (linea: string) => void;

const PATRON_SECRETO = /[0-9A-Z]{4}(-?[0-9A-Z]{4}){3}/;
const PATRON_CORREO = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PATRON_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** true si el texto parece un secreto de canario o un correo (y por tanto no se registra). */
export function pareceSensible(texto: string): boolean {
  if (PATRON_UUID.test(texto)) {
    return false;
  }
  return PATRON_SECRETO.test(texto) || PATRON_CORREO.test(texto);
}

/** Devuelve solo campos permitidos, con strings recortados y sin secretos ni correos. */
export function filtrarCampos(campos: Record<string, unknown>): Record<string, ValorRegistro> {
  const salida: Record<string, ValorRegistro> = {};
  const nombres = Object.keys(campos);
  for (let i = 0; i < nombres.length; i++) {
    const nombre = nombres[i];
    if (CAMPOS_PERMITIDOS.indexOf(nombre) < 0) {
      continue;
    }
    const valor = campos[nombre];
    if (typeof valor === "string") {
      if (pareceSensible(valor)) {
        continue;
      }
      salida[nombre] = valor.length > LARGO_MAXIMO_TEXTO ? valor.slice(0, LARGO_MAXIMO_TEXTO) : valor;
    } else if (typeof valor === "number") {
      if (Number.isFinite(valor)) {
        salida[nombre] = valor;
      }
    } else if (typeof valor === "boolean" || valor === null) {
      salida[nombre] = valor;
    }
  }
  return salida;
}

/** Escribe una linea JSON con campos filtrados. `salida` y `ahora` se inyectan en pruebas. */
export function registrar(
  nivel: NivelRegistro,
  evento: string,
  campos: Record<string, unknown> = {},
  salida: SalidaRegistro = console.log,
  ahora: () => Date = () => new Date(),
): void {
  const filtrados = filtrarCampos(campos);
  const eventoSeguro = pareceSensible(evento) ? "evento_descartado" : evento.slice(0, LARGO_MAXIMO_TEXTO);
  const registro: Record<string, ValorRegistro> = {
    ...filtrados,
    ts: ahora().toISOString(),
    nivel,
    evento: eventoSeguro,
  };
  salida(JSON.stringify(registro));
}
