// Selección de obras por titular (design §9.1, R10.1–10.2, R15.5–5b). Funciones puras:
// sin red ni base de datos. El resultado depende solo de los datos y de la semilla, no del orden
// en que lleguen las obras.
import { type GeneradorAleatorio, mulberry32 } from "./estadistica.ts";
import type { TipoSondeo } from "./clientes/tipos.ts";

export type ReglaObra = "libre" | "de_pago" | "prohibido";
export type ModoCorrida = "simulado" | "real";
export type SiembraCanario = "servido" | "publicado" | "simulada" | "ninguna";

export interface CanarioDeObra {
  siembra: SiembraCanario;
  sembrado: boolean;
}

export interface ObraCandidata {
  id: string;
  creadorId: string;
  tipo: string;
  estado: string;
  regla: ReglaObra;
  idioma: string | null;
  titulo: string;
  /** Consultas de los últimos 90 días (tabla consultas). */
  consultas90: number;
  /** Pruebas de esta obra en corridas anteriores (rotación). */
  pruebasAnteriores: number;
  /** Canario activo de la obra, o null. */
  canario: CanarioDeObra | null;
}

export interface EstrategiaSeleccion {
  elegir(obras: ObraCandidata[], cupo: number, aleatorio: GeneradorAleatorio): ObraCandidata[];
}

/** Motivo por el que una obra no es candidata, o null si lo es. */
export function motivoNoCandidata(obra: ObraCandidata, modo: ModoCorrida): string | null {
  if (obra.tipo !== "texto") return "obra_no_texto";
  if (obra.estado !== "lista") return "obra_no_lista";
  if (obra.regla === "prohibido") return "regla_prohibido"; // [DECISION D2]: se excluyen
  if (obra.regla !== "libre" && obra.regla !== "de_pago") return "regla_desconocida";
  if (obra.canario === null) return "sin_canario";
  if (!canarioApto(obra.canario, modo)) return "canario_no_apto";
  return null;
}

/**
 * Un canario sirve para el modo de la corrida:
 * - real: canarios servidos o publicados [EXTENSION] y sembrados (nunca una siembra simulada, R1.11).
 * - simulado: cualquier canario sembrado.
 */
export function canarioApto(canario: CanarioDeObra, modo: ModoCorrida): boolean {
  if (!canario.sembrado) return false;
  if (modo === "real") return canario.siembra === "servido" || canario.siembra === "publicado";
  return canario.siembra === "servido" || canario.siembra === "simulada";
}

/**
 * Tipos de sondeo de una obra elegida [DECISION D8]: `recuerdo` siempre (solo envía el título);
 * `prefijo` solo si la regla está en `reglasPrefijo` (envía texto de la obra). Obras prohibidas: ninguno.
 */
export function tiposDeSondeo(regla: ReglaObra, reglasPrefijo: string[]): TipoSondeo[] {
  if (regla === "prohibido") return [];
  const tipos: TipoSondeo[] = [];
  if (reglasPrefijo.indexOf(regla) >= 0) tipos.push("prefijo");
  tipos.push("recuerdo");
  return tipos;
}

/** Semilla de 32 bits derivada (FNV-1a) de la semilla de la corrida y un texto, por ejemplo el titular. */
export function semillaDerivada(semilla: number, texto: string): number {
  let h = 0x811c9dc5;
  const bytes = new TextEncoder().encode(`${semilla >>> 0}|${texto}`);
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Generador para desempatar las obras de un titular: mulberry32(semillaDerivada(semilla, creadorId)). */
export function generadorPorTitular(semilla: number, creadorId: string): GeneradorAleatorio {
  return mulberry32(semillaDerivada(semilla, creadorId));
}

/** Barajado Fisher-Yates en una copia. */
export function barajar<T>(lista: T[], aleatorio: GeneradorAleatorio): T[] {
  const copia: T[] = [];
  for (let i = 0; i < lista.length; i++) copia.push(lista[i]);
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(aleatorio.siguiente() * (i + 1));
    const tmp = copia[i];
    copia[i] = copia[j];
    copia[j] = tmp;
  }
  return copia;
}

function ordenarPorId(obras: ObraCandidata[]): ObraCandidata[] {
  const copia: ObraCandidata[] = [];
  for (let i = 0; i < obras.length; i++) copia.push(obras[i]);
  copia.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return copia;
}

/**
 * Mitad del cupo (redondeo hacia arriba) a las más consultadas en 90 días; el resto a las de menos
 * pruebas anteriores. Los empates se resuelven con el barajado sembrado. Recibe solo candidatas.
 */
export class EstrategiaMixta implements EstrategiaSeleccion {
  elegir(obras: ObraCandidata[], cupo: number, aleatorio: GeneradorAleatorio): ObraCandidata[] {
    if (!Number.isInteger(cupo) || cupo < 0) throw new Error("cupo debe ser un entero >= 0");
    // orden canónico por id y luego barajado sembrado: así el orden de entrada no importa
    const base = barajar(ordenarPorId(obras), aleatorio);
    if (cupo >= base.length) return base;

    const porConsultas: ObraCandidata[] = [];
    for (let i = 0; i < base.length; i++) porConsultas.push(base[i]);
    porConsultas.sort((a, b) => b.consultas90 - a.consultas90); // sort es estable: empates quedan barajados

    const elegidas: ObraCandidata[] = [];
    const usadas = new Set<string>();
    const cupoConsultadas = Math.ceil(cupo / 2);
    for (let i = 0; i < porConsultas.length && elegidas.length < cupoConsultadas; i++) {
      elegidas.push(porConsultas[i]);
      usadas.add(porConsultas[i].id);
    }

    const porRotacion: ObraCandidata[] = [];
    for (let i = 0; i < base.length; i++) {
      if (!usadas.has(base[i].id)) porRotacion.push(base[i]);
    }
    porRotacion.sort((a, b) => a.pruebasAnteriores - b.pruebasAnteriores);
    for (let i = 0; i < porRotacion.length && elegidas.length < cupo; i++) {
      elegidas.push(porRotacion[i]);
    }
    return elegidas;
  }
}

export interface SeleccionTitular {
  elegidas: ObraCandidata[];
  /** Obras descartadas con su motivo (para el registro de la corrida). */
  descartadas: { obraId: string; motivo: string }[];
}

/** Filtra candidatas de un titular y aplica la estrategia con el generador de ese titular. */
export function seleccionarObrasDeTitular(
  obras: ObraCandidata[],
  opciones: {
    modo: ModoCorrida;
    cupo: number;
    semilla: number;
    creadorId: string;
    estrategia?: EstrategiaSeleccion;
  },
): SeleccionTitular {
  const candidatas: ObraCandidata[] = [];
  const descartadas: { obraId: string; motivo: string }[] = [];
  for (let i = 0; i < obras.length; i++) {
    const obra = obras[i];
    if (obra.creadorId !== opciones.creadorId) {
      throw new Error("seleccionarObrasDeTitular recibio una obra de otro titular");
    }
    const motivo = motivoNoCandidata(obra, opciones.modo);
    if (motivo === null) candidatas.push(obra);
    else descartadas.push({ obraId: obra.id, motivo });
  }
  const estrategia = opciones.estrategia ?? new EstrategiaMixta();
  const elegidas = estrategia.elegir(
    candidatas,
    opciones.cupo,
    generadorPorTitular(opciones.semilla, opciones.creadorId),
  );
  return { elegidas, descartadas };
}
