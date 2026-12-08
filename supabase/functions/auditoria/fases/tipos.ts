// Tipos comunes de las fases por lotes (design §9.2). Sin red ni base de datos.
import type { Ejecutor } from "../bd.ts";
import type { ConfigAuditoria } from "../config.ts";
import type { CatalogoPlantillas } from "../plantillas.ts";
import type { LlamarRpc, SembradorCanario } from "../sembrador.ts";
import type { ModoCorrida } from "../seleccion.ts";
import type { ClienteModelo } from "../clientes/tipos.ts";
import type { ConfigMock } from "../clientes/mock.ts";
import type { OpcionesFabrica } from "../clientes/fabrica.ts";

export const LOTE_TITULARES_PLANEAR = 50;
export const LOTE_PRUEBAS_EVALUAR = 500;
export const LOTE_RANGOS_HOLM = 2000;

/** Fila de `auditoria_corridas` con los tipos de TypeScript (numeric y bigint llegan como texto). */
export interface FilaCorrida {
  id: string;
  periodo: string;
  modo: ModoCorrida;
  estado: string;
  fase: string;
  alfa: number;
  semilla: number;
  presupuestoMaxUsd: number;
  pctMaxPorTitular: number;
  costoUsd: number;
  costoInciertoUsd: number;
  cursorFase: string | null;
  cancelacionPedida: boolean;
  preregistradaEn: Date | null;
}

export interface DepsMotor {
  sql: Ejecutor;
  config: ConfigAuditoria;
  /** Construye el sembrador del modo de la corrida sobre un LlamarRpc (de la transaccion del lote). */
  fabricaSembrador: (rpc: LlamarRpc, modo: ModoCorrida) => SembradorCanario;
  /** Solo para pruebas: limita los modelos que se planean. En produccion no se usa. */
  modelosIds?: string[];
  /** Opciones de la fabrica de clientes (configMock, clientePrueba, constructores). Las usa `ejecutar`. */
  opcionesFabrica?: OpcionesFabrica;
  /** Construye la configuracion del mock de una corrida simulada (anclajes de sus canarios), por modelo. */
  configMockDe?: (corridaId: string, modeloId: string) => Promise<ConfigMock>;
  /** Cliente inyectado (solo entorno `pruebas`); ver `crearMotor({ clientePrueba })`. */
  clientePrueba?: ClienteModelo;
  /** Opciones de `conReintentos` (espera base, tope, reloj); solo las pruebas las cambian. */
  reintentos?: {
    baseMs?: number;
    topeMs?: number;
    aleatorio?: () => number;
    dormir?: (ms: number) => Promise<void>;
  };
  /** Rangos de Holm por lote (por defecto LOTE_RANGOS_HOLM); solo las pruebas lo cambian. */
  loteHolm?: number;
  /** Salida de logs; por defecto console.log. */
  salidaRegistro?: (linea: string) => void;
}

export interface ContextoFase {
  /** Transaccion del lote si la fase es transaccional; si no, el cliente. */
  sql: Ejecutor;
  deps: DepsMotor;
  config: ConfigAuditoria;
  corrida: FilaCorrida;
  loteId: string;
  catalogo: CatalogoPlantillas;
}

export interface ResultadoFase {
  /** true si la fase no tiene mas trabajo: el motor pasa a la fase siguiente. */
  terminada: boolean;
  /** Cursor para el siguiente lote de la misma fase (null si termino o no usa cursor). */
  cursor: string | null;
  /** Fase a la que pasa la corrida si difiere de `Fase.siguiente` (p. ej. una corrida cancelada no se publica). */
  faseSiguiente?: string;
  /** Cursor con el que arranca la fase siguiente (p. ej. `holm_ordenar` deja '0' para `holm_ajustar`). */
  cursorSiguiente?: string | null;
  /** Unidades de trabajo que faltan en esta fase. */
  pendientes: number;
  /** Contadores del lote, para el log. */
  conteo?: Record<string, number>;
}

export interface Fase {
  nombre: string;
  /** Fase a la que pasa la corrida al terminar esta. */
  siguiente: string;
  /**
   * true: el motor abre una transaccion y guarda en ella el cursor y el avance de fase junto con el
   * trabajo del lote. false: la fase hace llamadas externas y guarda por su cuenta (p. ej. `ejecutar`).
   */
  transaccional: boolean;
  lote(ctx: ContextoFase): Promise<ResultadoFase>;
}

export class ErrorMotor extends Error {
  codigo: string;
  constructor(codigo: string, mensaje?: string) {
    super(mensaje ?? codigo);
    this.name = "ErrorMotor";
    this.codigo = codigo;
  }
}

export const UUID_NULO = "00000000-0000-0000-0000-000000000000";
