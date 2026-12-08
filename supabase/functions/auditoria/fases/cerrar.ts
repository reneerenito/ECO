// Fase `cerrar` (design §9.2; R12.1, R12.5). Fija el estado final de la corrida:
//   cancelada             si se pidio cancelar (no se publica);
//   abortada_presupuesto  si quedaron sondeos sin ejecutar (la fase `ejecutar` solo termina asi cuando ya
//                         no caben en el presupuesto);
//   parcial               si algun sondeo termino en `error`;
//   completada            en otro caso.
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";

async function alerta(ctx: ContextoFase, tipo: string, detalle: Record<string, number>): Promise<void> {
  await ctx.sql`
    insert into auditoria_alertas (corrida_id, tipo, clave, detalle)
    values (${ctx.corrida.id}::uuid, ${tipo}, 'corrida', ${JSON.stringify(detalle)}::text::jsonb)
    on conflict (corrida_id, tipo, clave) do nothing`;
}

export const faseCerrar: Fase = {
  nombre: "cerrar",
  siguiente: "publicar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const [n] = await ctx.sql`
      select count(*) filter (where estado = 'error')::int as errores,
             count(*) filter (where estado in ('pendiente', 'reservado'))::int as pendientes
        from auditoria_sondeos where corrida_id = ${ctx.corrida.id}::uuid`;
    const errores = Number(n.errores);
    const pendientes = Number(n.pendientes);
    const [c] = await ctx.sql`
      select cancelacion_pedida from auditoria_corridas where id = ${ctx.corrida.id}::uuid`;

    let estado: string;
    let faseSiguiente: string | undefined;
    if (c.cancelacion_pedida === true) {
      estado = "cancelada";
      faseSiguiente = "terminada";
      // una reserva vencida pudo cobrarse: su cota va a costo_incierto_usd (design §9.3)
      await ctx.sql`
        update auditoria_corridas set costo_incierto_usd = costo_incierto_usd + coalesce((
          select sum(cota_usd) from auditoria_sondeos
           where corrida_id = ${ctx.corrida.id}::uuid and estado = 'reservado' and reservado_hasta < now()), 0)
         where id = ${ctx.corrida.id}::uuid`;
      // lo que no se llego a ejecutar queda `cancelado` (no `pendiente`)
      await ctx.sql`
        update auditoria_sondeos set estado = 'cancelado', terminado_en = now(), lote_id = null, reservado_hasta = null
         where corrida_id = ${ctx.corrida.id}::uuid and estado in ('pendiente', 'reservado')`;
    } else if (pendientes > 0) {
      estado = "abortada_presupuesto";
      await alerta(ctx, "presupuesto_agotado", { pendientes });
    } else if (errores > 0) {
      estado = "parcial";
      await alerta(ctx, "corrida_parcial", { errores });
    } else {
      estado = "completada";
    }
    await ctx.sql`
      update auditoria_corridas
         set estado = ${estado},
             terminada_en = case when ${estado} = 'cancelada' then now() else terminada_en end
       where id = ${ctx.corrida.id}::uuid`;
    registrar("info", "corrida_cerrada", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "cerrar",
      estado,
      conteo: errores,
      pendientes,
    }, ctx.deps.salidaRegistro);
    return { terminada: true, cursor: null, pendientes: 0, faseSiguiente, conteo: { errores, pendientes } };
  },
};
