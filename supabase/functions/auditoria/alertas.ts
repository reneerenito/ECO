// Alertas para el operador (design §10, §12, §14; R14.5). Las crean las fases al cerrar o validar una corrida;
// aqui solo se leen las pendientes y se marcan atendidas. Nada de lo que se devuelve incluye secretos, prompts,
// respuestas ni datos personales: `detalle` solo trae conteos y ids.
import type { Ejecutor } from "./bd.ts";
import { ErrorCorrida } from "./corridas.ts";

export const TIPOS_ALERTA = [
  "corrida_fallida",
  "corrida_parcial",
  "costo_alto",
  "control_negativo",
  "control_positivo",
  "presupuesto_agotado",
] as const;

/** Accion sugerida por tipo; el workflow la copia al correo del operador. Detalle en docs/auditoria/operacion.md. */
export const ACCION_SUGERIDA: Record<string, string> = {
  corrida_fallida:
    "La corrida quedo fallida. Revisa GET /auditoria/salud y los logs de la funcion, corrige la causa y crea la corrida del periodo siguiente o repite el lote.",
  corrida_parcial:
    "Algunos sondeos terminaron en error. Revisa errores_por_tipo de la corrida (auditoria_metricas) y la llave y la cuota del proveedor. El informe se publica con cobertura parcial.",
  costo_alto:
    "El costo supero el porcentaje de alerta del presupuesto. Revisa precios en auditoria_modelos y el numero de sondeos por corrida antes de la siguiente.",
  control_negativo:
    "Un control negativo detecto un secreto: falla del pipeline (secreto filtrado a un prompt, detector permisivo o contaminacion). El modelo queda invalido en la corrida; no uses esos resultados hasta revisar.",
  control_positivo:
    "El control positivo fallo: el adaptador, la captura o el detector no funcionan para ese modelo. El modelo queda invalido; revisa el adaptador y la llave.",
  presupuesto_agotado:
    "La corrida se cerro por presupuesto con sondeos sin ejecutar. Sube AUDITORIA_PRESUPUESTO_MAX_USD solo si lo decide el equipo, o reduce las obras por titular.",
};

export interface AlertaPendiente {
  id: string;
  corrida_id: string | null;
  tipo: string;
  clave: string;
  detalle: Record<string, unknown>;
  creada_en: string;
  accion_sugerida: string;
}

export async function alertasPendientes(sql: Ejecutor, limite = 50): Promise<AlertaPendiente[]> {
  const filas = await sql`
    select a.id, a.corrida_id, a.tipo, a.clave, a.detalle, a.creada_en,
           c.periodo, c.modo
      from auditoria_alertas a
      left join auditoria_corridas c on c.id = a.corrida_id
     where a.atendida_en is null
     order by a.creada_en, a.id
     limit ${limite}`;
  const salida: AlertaPendiente[] = [];
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    const detalle: Record<string, unknown> = { ...(f.detalle as Record<string, unknown>) };
    if (f.periodo !== null && f.periodo !== undefined) detalle.periodo = f.periodo;
    if (f.modo !== null && f.modo !== undefined) detalle.modo = f.modo;
    salida.push({
      id: f.id as string,
      corrida_id: (f.corrida_id as string | null) ?? null,
      tipo: f.tipo as string,
      clave: f.clave as string,
      detalle,
      creada_en: new Date(f.creada_en as string).toISOString(),
      accion_sugerida: ACCION_SUGERIDA[f.tipo as string] ?? "Revisa docs/auditoria/operacion.md.",
    });
  }
  return salida;
}

/** Marca atendida una alerta. Repetir no cambia la fecha. 404 si no existe. */
export async function marcarAtendida(
  sql: Ejecutor,
  id: string,
): Promise<{ id: string; atendida_en: string }> {
  const filas = await sql`
    update auditoria_alertas set atendida_en = coalesce(atendida_en, now())
     where id = ${id}::uuid returning id, atendida_en`;
  if (filas.length === 0) throw new ErrorCorrida(404, "alerta_no_encontrada", "La alerta no existe.");
  return { id: filas[0].id as string, atendida_en: new Date(filas[0].atendida_en as string).toISOString() };
}
