// Fase `resumir` (design §6.4, §8.5; R5.6). Asigna el nivel de cada prueba (hasta 500 por lote, cursor = id)
// y, en el ultimo lote, crea la alerta `costo_alto` una sola vez si el gasto cruzo AUDITORIA_PCT_ALERTA_COSTO.
import { nivelDe } from "../estadistica.ts";
import { N_MINIMO_DIFUSA, resolucionMinima } from "../difusa.ts";
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { LOTE_PRUEBAS_EVALUAR, UUID_NULO } from "./tipos.ts";
import { validezDeModelos } from "./validar.ts";

export const faseResumir: Fase = {
  nombre: "resumir",
  siguiente: "cerrar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const cursor = ctx.corrida.cursorFase ?? UUID_NULO;
    const validez = await validezDeModelos(ctx.sql, ctx.corrida.id);
    const invalidos = new Set<string>();
    for (let i = 0; i < validez.length; i++) {
      if (!validez[i].positivoValido || !validez[i].negativosLimpios) invalidos.add(validez[i].modeloId);
    }
    const pruebas = await ctx.sql`
      select id, modelo_id, prueba, resolucion_minima, n_sondeos, k_detecciones, log_p_crudo, log_p_ajustado
        from auditoria_resultados
       where corrida_id = ${ctx.corrida.id}::uuid and id > ${cursor}::uuid
       order by id limit ${LOTE_PRUEBAS_EVALUAR}`;
    let ultimo = cursor;
    const conteo: Record<string, number> = {};
    for (let i = 0; i < pruebas.length; i++) {
      const p = pruebas[i];
      ultimo = p.id as string;
      const nivel = nivelDe({
        invalido: invalidos.has(p.modelo_id as string),
        n: Number(p.n_sondeos),
        k: Number(p.k_detecciones),
        logPCrudo: Number(p.log_p_crudo),
        logPAjustado: p.log_p_ajustado === null ? 0 : Number(p.log_p_ajustado),
        alfa: ctx.corrida.alfa,
        difusa: p.prueba === "difusa",
        // resolucion_minima = 1/(1+N): N < 99 si es mayor que 1/100
        difusaLimitada: p.prueba === "difusa" &&
          (p.resolucion_minima === null ||
            Number(p.resolucion_minima) > resolucionMinima(N_MINIMO_DIFUSA) + 1e-12),
      });
      conteo[nivel] = (conteo[nivel] ?? 0) + 1;
      await ctx.sql`update auditoria_resultados set nivel = ${nivel} where id = ${ultimo}::uuid`;
    }
    const terminada = pruebas.length < LOTE_PRUEBAS_EVALUAR;
    if (terminada) {
      const [c] = await ctx.sql`
        select costo_usd, costo_incierto_usd, presupuesto_max_usd from auditoria_corridas
         where id = ${ctx.corrida.id}::uuid`;
      const gastado = Number(c.costo_usd) + Number(c.costo_incierto_usd);
      if (gastado >= ctx.config.pctAlertaCosto / 100 * Number(c.presupuesto_max_usd)) {
        await ctx.sql`
          insert into auditoria_alertas (corrida_id, tipo, clave, detalle)
          values (${ctx.corrida.id}::uuid, 'costo_alto', 'corrida',
                  ${JSON.stringify({ pct_alerta: ctx.config.pctAlertaCosto })}::text::jsonb)
          on conflict (corrida_id, tipo, clave) do nothing`;
      }
    }
    registrar("info", "fase_resumir_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "resumir",
      conteo: pruebas.length,
      pendientes: terminada ? 0 : 1,
    }, ctx.deps.salidaRegistro);
    return { terminada, cursor: terminada ? null : ultimo, pendientes: terminada ? 0 : 1, conteo };
  },
};
