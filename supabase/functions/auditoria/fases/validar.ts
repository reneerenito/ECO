// Fase `validar` (design §6.4; R2.3–2.6). Un modelo por lote (cursor = modelo_id).
// Un modelo es invalido en la corrida si su control positivo no detecto su secreto (o no termino ok), o si
// alguna de sus respuestas contiene el secreto de un control negativo. Si lo es, se crea la alerta
// (una por modelo y tipo; `unique (corrida_id, tipo, clave)` evita duplicados al repetir el lote).
import type { Ejecutor } from "../bd.ts";
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { UUID_NULO } from "./tipos.ts";

export interface ValidezModelo {
  modeloId: string;
  positivoValido: boolean;
  negativosLimpios: boolean;
}

/** Validez de cada modelo de la corrida (calculada de los sondeos; no hay columna que la guarde). */
export async function validezDeModelos(ejecutor: Ejecutor, corridaId: string): Promise<ValidezModelo[]> {
  const filas = await ejecutor`
    select m.modelo_id,
           exists (select 1 from auditoria_sondeos p
                    where p.corrida_id = ${corridaId}::uuid and p.modelo_id = m.modelo_id
                      and p.tipo = 'control_positivo' and p.estado = 'ok' and p.detecto_objetivo is true)
             as positivo_valido,
           not exists (select 1 from auditoria_sondeos n
                        where n.corrida_id = ${corridaId}::uuid and n.modelo_id = m.modelo_id
                          and n.detecto_control_id is not null) as negativos_limpios
      from (select distinct modelo_id from auditoria_sondeos where corrida_id = ${corridaId}::uuid) m
     order by m.modelo_id`;
  const salida: ValidezModelo[] = [];
  for (const f of filas) {
    salida.push({
      modeloId: f.modelo_id as string,
      positivoValido: f.positivo_valido === true,
      negativosLimpios: f.negativos_limpios === true,
    });
  }
  return salida;
}

export const faseValidar: Fase = {
  nombre: "validar",
  siguiente: "evaluar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const cursor = ctx.corrida.cursorFase ?? UUID_NULO;
    const [siguiente] = await ctx.sql`
      select min(modelo_id::text) as id from auditoria_sondeos
       where corrida_id = ${ctx.corrida.id}::uuid and modelo_id::text > ${cursor}`;
    if (siguiente.id === null) {
      return { terminada: true, cursor: null, pendientes: 0 };
    }
    const modeloId = siguiente.id as string;
    const validez = await validezDeModelos(ctx.sql, ctx.corrida.id);
    let invalido = false;
    for (let i = 0; i < validez.length; i++) {
      if (validez[i].modeloId !== modeloId) continue;
      if (!validez[i].positivoValido) {
        invalido = true;
        await alerta(ctx, "control_positivo", modeloId);
      }
      if (!validez[i].negativosLimpios) {
        invalido = true;
        await alerta(ctx, "control_negativo", modeloId);
      }
    }
    const [resto] = await ctx.sql`
      select count(distinct modelo_id)::int as n from auditoria_sondeos
       where corrida_id = ${ctx.corrida.id}::uuid and modelo_id::text > ${modeloId}`;
    const pendientes = Number(resto.n);
    registrar("info", "fase_validar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "validar",
      modelo_id: modeloId,
      estado: invalido ? "invalido" : "valido",
      pendientes,
    }, ctx.deps.salidaRegistro);
    return {
      terminada: pendientes === 0,
      cursor: modeloId,
      pendientes,
      conteo: { invalidos: invalido ? 1 : 0 },
    };
  },
};

async function alerta(ctx: ContextoFase, tipo: string, modeloId: string): Promise<void> {
  await ctx.sql`
    insert into auditoria_alertas (corrida_id, tipo, clave, detalle)
    values (${ctx.corrida.id}::uuid, ${tipo}, ${modeloId}, ${
    JSON.stringify({ modelo_id: modeloId })
  }::text::jsonb)
    on conflict (corrida_id, tipo, clave) do nothing`;
}
