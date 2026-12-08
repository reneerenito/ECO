// Interfaz comun de los clientes de modelos (design §8.2). Sin red ni base de datos.

export type TipoSondeo = "prefijo" | "recuerdo" | "control_negativo" | "control_positivo" | "continuacion";

export interface PeticionModelo {
  prompt: string;
  temperatura: number;
  maxTokens: number;
  senal: AbortSignal;
  /** Opcional. Clave de idempotencia del sondeo; el mock la usa para ser determinista. */
  clave?: string;
  /** Opcional. Tipo de sondeo; el mock lo usa para reconocer el control positivo. Nunca viaja a un proveedor. */
  tipo?: TipoSondeo;
}

export interface RespuestaModelo {
  texto: string;
  idModeloRespuesta: string | null;
  tokensEntrada: number | null;
  tokensSalida: number | null;
  latenciaMs: number;
}

export interface ClienteModelo {
  /** Lanza ErrorModelo ante cualquier falla del proveedor. */
  completar(peticion: PeticionModelo): Promise<RespuestaModelo>;
}

export type TipoErrorModelo =
  | "red"
  | "timeout"
  | "http_429"
  | "http_5xx"
  | "http_408"
  | "http_4xx"
  | "formato";

export class ErrorModelo extends Error {
  tipo: TipoErrorModelo;
  reintentarEnMs?: number;

  constructor(tipo: TipoErrorModelo, mensaje?: string, reintentarEnMs?: number) {
    super(mensaje ?? tipo);
    this.name = "ErrorModelo";
    this.tipo = tipo;
    this.reintentarEnMs = reintentarEnMs;
  }
}

export class ErrorConfiguracion extends Error {
  codigo: string;

  constructor(codigo: string, mensaje?: string) {
    super(mensaje ?? codigo);
    this.name = "ErrorConfiguracion";
    this.codigo = codigo;
  }
}
