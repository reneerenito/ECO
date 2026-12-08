// Clientes de prueba y utilidades de ejecucion compartidas por las pruebas de fases (T10b en adelante).
import type { ClienteModelo, PeticionModelo, RespuestaModelo } from "../../clientes/tipos.ts";
import { crearMotor } from "../../fases/motor.ts";
import type { DepsMotor } from "../../fases/tipos.ts";
import type { Sql } from "./bd.ts";
import { avanzarHasta, configDePrueba, depsDePrueba, type EscenarioFases } from "./fases.ts";

export type Respuesta = (p: PeticionModelo, llamada: number) => RespuestaModelo | Promise<RespuestaModelo>;

/** Cliente de prueba que registra cada peticion y responde con la funcion dada. */
export class Registrador implements ClienteModelo {
  peticiones: PeticionModelo[] = [];
  llamadasPorClave = new Map<string, number>();
  constructor(private responder: Respuesta = () => respuestaOk()) {}
  async completar(p: PeticionModelo): Promise<RespuestaModelo> {
    this.peticiones.push(p);
    const n = (this.llamadasPorClave.get(p.clave ?? "") ?? 0) + 1;
    this.llamadasPorClave.set(p.clave ?? "", n);
    return await this.responder(p, n);
  }
}

export function respuestaOk(sobre: Partial<RespuestaModelo> = {}): RespuestaModelo {
  return {
    texto: "No tengo informacion verificable sobre esa referencia.",
    idModeloRespuesta: "modelo-prueba-1",
    tokensEntrada: 100,
    tokensSalida: 50,
    latenciaMs: 5,
    ...sobre,
  };
}

export function depsConCliente(
  sql: Sql,
  e: EscenarioFases,
  cliente: ClienteModelo,
  cambios: Record<string, string> = {},
  modelosIds?: string[],
) {
  const deps: DepsMotor = {
    ...depsDePrueba(sql, e.modeloId, configDePrueba(cambios)),
    ...(modelosIds ? { modelosIds } : {}),
    clientePrueba: cliente,
    reintentos: { dormir: () => Promise.resolve(), baseMs: 1, topeMs: 20_000 },
  };
  return deps;
}

/** Avanza lotes de `ejecutar` hasta que la corrida pase a `validar` (maximo 30 lotes). */
export async function ejecutarTodo(deps: DepsMotor, corridaId: string): Promise<number> {
  const motor = crearMotor(deps);
  for (let lotes = 1; lotes <= 30; lotes++) {
    const r = await motor.avanzar(corridaId);
    if (r.faseTerminada) return lotes;
  }
  throw new Error("ejecutar no termino en 30 lotes");
}

export async function prepararEjecucion(sql: Sql, deps: DepsMotor, e: EscenarioFases): Promise<void> {
  await avanzarHasta(crearMotor(deps), e.corridaId, sql, "ejecutar");
}
