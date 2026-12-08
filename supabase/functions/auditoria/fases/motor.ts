// Motor de fases (design §9.2). `avanzar` hace UN lote de la fase actual de una corrida:
//  1. toma el arriendo de la corrida (una sola invocacion activa); si otra lo tiene, `lote_en_curso`;
//  2. despacha por fase;
//  3. guarda el cursor y, si la fase termino, el avance a la fase siguiente, en la MISMA transaccion
//     que el trabajo del lote (fases transaccionales);
//  4. suelta el arriendo.
// Repetir un lote tiene el mismo efecto que ejecutarlo una vez: cada fase es idempotente.
import { cargarCatalogo, type Ejecutor } from "../bd.ts";
import { ErrorConfiguracion } from "../clientes/tipos.ts";
import { registrar } from "../registro.ts";
import { faseSembrar } from "./sembrar.ts";
import { faseEjecutar } from "./ejecutar.ts";
import { fasePlanear } from "./planear.ts";
import { fasePreregistrar } from "./preregistrar.ts";
import { faseValidar } from "./validar.ts";
import { faseEvaluar } from "./evaluar.ts";
import { faseHolmAjustar, faseHolmOrdenar } from "./holm.ts";
import { faseResumir } from "./resumir.ts";
import { faseCerrar } from "./cerrar.ts";
import { fasePublicar } from "./publicar.ts";
import {
  type ContextoFase,
  type DepsMotor,
  ErrorMotor,
  type Fase,
  type FilaCorrida,
  type ResultadoFase,
} from "./tipos.ts";

/** Fases implementadas, por nombre. Orden de ejecucion: cada fase declara su siguiente. */
export const FASES: Fase[] = [
  faseSembrar,
  fasePlanear,
  fasePreregistrar,
  faseEjecutar,
  faseValidar,
  faseEvaluar,
  faseHolmOrdenar,
  faseHolmAjustar,
  faseResumir,
  faseCerrar,
  fasePublicar,
];

const ESTADOS_DEFINITIVOS = ["fallida", "cancelada"];

/** Errores inesperados seguidos que llevan una corrida a `fallida` (design §9.2). */
export const MAX_ERRORES_SEGUIDOS = 3;

/** Fases que una cancelacion salta: la corrida pasa directo a `cerrar` (salvo `ejecutar`, que drena reservas). */
const FASES_ANTES_DE_CERRAR = [
  "sembrar",
  "planear",
  "preregistrar",
  "validar",
  "evaluar",
  "holm_ordenar",
  "holm_ajustar",
  "resumir",
];

/** Motivo de fin sin datos sensibles: nombre del error y codigo, nunca el mensaje. */
export function motivoDeError(error: unknown): string {
  const nombre = error instanceof Error ? error.name : "desconocido";
  const codigo = (error as { codigo?: unknown; code?: unknown })?.codigo ??
    (error as { code?: unknown })?.code;
  return typeof codigo === "string" && /^[A-Za-z0-9_]{1,40}$/.test(codigo) ? `${nombre}:${codigo}` : nombre;
}

/**
 * Cuenta un error inesperado de un lote. Al llegar a MAX_ERRORES_SEGUIDOS la corrida queda `fallida`, con
 * `motivo_fin` y la alerta `corrida_fallida`. Se ejecuta fuera de la transaccion del lote (que ya se deshizo).
 */
async function contarError(sql: Ejecutor, corridaId: string, error: unknown): Promise<number> {
  const motivo = motivoDeError(error);
  const [c] = await sql`
    update auditoria_corridas set errores_seguidos = errores_seguidos + 1
     where id = ${corridaId}::uuid returning errores_seguidos`;
  const n = Number(c.errores_seguidos);
  if (n >= MAX_ERRORES_SEGUIDOS) {
    await sql`
      update auditoria_corridas
         set estado = 'fallida', motivo_fin = ${motivo}, terminada_en = coalesce(terminada_en, now())
       where id = ${corridaId}::uuid and estado not in ('fallida', 'cancelada')`;
    await sql`
      insert into auditoria_alertas (corrida_id, tipo, clave, detalle)
      values (${corridaId}::uuid, 'corrida_fallida', 'corrida', ${
      JSON.stringify({ motivo, errores_seguidos: n })
    }::text::jsonb)
      on conflict (corrida_id, tipo, clave) do nothing`;
  }
  return n;
}

export interface ResultadoAvance {
  corridaId: string;
  loteId: string;
  fase: string;
  /** Fase en la que queda la corrida despues del lote. */
  faseSiguiente: string;
  /** true si este lote termino la fase. */
  faseTerminada: boolean;
  pendientes: number;
  conteo: Record<string, number>;
}

export function buscarFase(nombre: string, fases: Fase[] = FASES): Fase | null {
  for (let i = 0; i < fases.length; i++) {
    if (fases[i].nombre === nombre) return fases[i];
  }
  return null;
}

export function filaACorrida(f: Record<string, unknown>): FilaCorrida {
  return {
    id: f.id as string,
    periodo: f.periodo as string,
    modo: f.modo as FilaCorrida["modo"],
    estado: f.estado as string,
    fase: f.fase as string,
    alfa: Number(f.alfa),
    semilla: Number(f.semilla),
    presupuestoMaxUsd: Number(f.presupuesto_max_usd),
    pctMaxPorTitular: Number(f.pct_max_por_titular),
    costoUsd: Number(f.costo_usd),
    costoInciertoUsd: Number(f.costo_incierto_usd),
    cursorFase: (f.cursor_fase as string | null) ?? null,
    cancelacionPedida: f.cancelacion_pedida === true,
    preregistradaEn: (f.preregistrada_en as Date | null) ?? null,
  };
}

async function leerCorrida(ejecutor: Ejecutor, corridaId: string, bloquear: boolean): Promise<FilaCorrida> {
  const filas = bloquear
    ? await ejecutor`select * from auditoria_corridas where id = ${corridaId}::uuid for update`
    : await ejecutor`select * from auditoria_corridas where id = ${corridaId}::uuid`;
  if (filas.length === 0) throw new ErrorMotor("corrida_inexistente", "la corrida no existe");
  return filaACorrida(filas[0]);
}

/** Guarda el cursor y el avance de fase. Solo escribe si el lote sigue siendo el titular del arriendo. */
async function guardarAvance(
  ejecutor: Ejecutor,
  corridaId: string,
  loteId: string,
  fase: Fase,
  resultado: ResultadoFase,
): Promise<void> {
  const filas = resultado.terminada
    ? await ejecutor`
        update auditoria_corridas set errores_seguidos = 0, fase = ${
      resultado.faseSiguiente ?? fase.siguiente
    }, cursor_fase = ${resultado.cursorSiguiente ?? null}
         where id = ${corridaId}::uuid and lote_activo_id = ${loteId}::uuid
        returning id`
    : await ejecutor`
        update auditoria_corridas set errores_seguidos = 0, cursor_fase = ${resultado.cursor}
         where id = ${corridaId}::uuid and lote_activo_id = ${loteId}::uuid
        returning id`;
  if (filas.length === 0) {
    throw new ErrorMotor("arriendo_perdido", "el lote perdio el arriendo de la corrida");
  }
}

export interface Motor {
  avanzar(corridaId: string): Promise<ResultadoAvance>;
}

export function crearMotor(deps: DepsMotor, fases: Fase[] = FASES): Motor {
  // un cliente inyectado solo existe para pruebas: en cualquier otro entorno es un error de arranque
  if (deps.clientePrueba !== undefined && deps.config.entorno !== "pruebas") {
    throw new ErrorConfiguracion(
      "cliente_prueba_no_permitido",
      "clientePrueba solo se acepta con ECO_ENTORNO = pruebas",
    );
  }
  return {
    async avanzar(corridaId: string): Promise<ResultadoAvance> {
      const inicial = await leerCorrida(deps.sql, corridaId, false);
      // `completada`, `parcial` y `abortada_presupuesto` todavia pasan por `publicar`; el resto es definitivo
      if (inicial.fase === "terminada" || ESTADOS_DEFINITIVOS.indexOf(inicial.estado) >= 0) {
        throw new ErrorMotor("corrida_terminada", `la corrida esta ${inicial.estado}`);
      }
      // candado de produccion: una corrida simulada no avanza en produccion sin ECO_PERMITIR_SIMULADO=true
      if (
        inicial.modo === "simulado" && deps.config.entorno === "produccion" && !deps.config.permitirSimulado
      ) {
        throw new ErrorMotor("modo_no_permitido", "El modo simulado esta deshabilitado en produccion.");
      }
      const fase = buscarFase(inicial.fase, fases);
      if (fase === null) {
        throw new ErrorMotor("fase_no_implementada", `la fase ${inicial.fase} no esta implementada`);
      }

      const loteId = crypto.randomUUID();
      const [arriendo] = await deps.sql`
        select auditoria_tomar_lote(${corridaId}::uuid, ${loteId}::uuid, ${deps.config.reservaSegundos}) as ok`;
      if (arriendo.ok !== true) {
        throw new ErrorMotor("lote_en_curso", "otra invocacion tiene la corrida");
      }

      const inicio = Date.now();
      try {
        // cancelacion pedida: las fases que no llaman a modelos se saltan hasta `cerrar`
        if (inicial.cancelacionPedida && FASES_ANTES_DE_CERRAR.indexOf(fase.nombre) >= 0) {
          await deps.sql`
            update auditoria_corridas set fase = 'cerrar', cursor_fase = null, errores_seguidos = 0
             where id = ${corridaId}::uuid and lote_activo_id = ${loteId}::uuid`;
          registrar("info", "corrida_cancelada_salto", {
            corrida_id: corridaId,
            lote_id: loteId,
            fase: fase.nombre,
          }, deps.salidaRegistro);
          return {
            corridaId,
            loteId,
            fase: fase.nombre,
            faseSiguiente: "cerrar",
            faseTerminada: true,
            pendientes: 0,
            conteo: {},
          };
        }
        const catalogo = await cargarCatalogo(deps.sql);
        catalogo.verificarIdiomaPorDefecto(deps.config.idiomaPorDefecto);

        let resultado: ResultadoFase;
        if (fase.transaccional) {
          resultado = await deps.sql.begin(async (tx) => {
            const ejecutor = tx as unknown as Ejecutor;
            // se relee con bloqueo: el cursor y la fase valen los de este instante
            const corrida = await leerCorrida(ejecutor, corridaId, true);
            if (corrida.fase !== fase.nombre) {
              throw new ErrorMotor("fase_cambiada", "la fase cambio mientras se tomaba el lote");
            }
            const ctx: ContextoFase = {
              sql: ejecutor,
              deps,
              config: deps.config,
              corrida,
              loteId,
              catalogo,
            };
            const r = await fase.lote(ctx);
            await guardarAvance(ejecutor, corridaId, loteId, fase, r);
            return r;
          });
        } else {
          const corrida = await leerCorrida(deps.sql, corridaId, false);
          const ctx: ContextoFase = {
            sql: deps.sql,
            deps,
            config: deps.config,
            corrida,
            loteId,
            catalogo,
          };
          resultado = await fase.lote(ctx);
          await guardarAvance(deps.sql, corridaId, loteId, fase, resultado);
        }

        registrar("info", "lote_terminado", {
          corrida_id: corridaId,
          lote_id: loteId,
          fase: fase.nombre,
          pendientes: resultado.pendientes,
          duracion_ms: Date.now() - inicio,
        }, deps.salidaRegistro);
        return {
          corridaId,
          loteId,
          fase: fase.nombre,
          faseSiguiente: resultado.terminada ? (resultado.faseSiguiente ?? fase.siguiente) : fase.nombre,
          faseTerminada: resultado.terminada,
          pendientes: resultado.pendientes,
          conteo: resultado.conteo ?? {},
        };
      } catch (error) {
        if (!(error instanceof ErrorMotor && error.codigo === "arriendo_perdido")) {
          const n = await contarError(deps.sql, corridaId, error);
          registrar("error", "lote_con_error", {
            corrida_id: corridaId,
            lote_id: loteId,
            fase: fase.nombre,
            conteo: n,
            estado: n >= MAX_ERRORES_SEGUIDOS ? "fallida" : "en_curso",
          }, deps.salidaRegistro);
        }
        throw error;
      } finally {
        await deps.sql`select auditoria_soltar_lote(${corridaId}::uuid, ${loteId}::uuid)`;
      }
    },
  };
}
