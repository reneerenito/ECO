// Fases `holm_ordenar` y `holm_ajustar` (design §6.3; R5.4–5.5). La aritmetica vive en SQL
// (`auditoria_holm_ordenar` y `auditoria_holm_ajustar`), que guardan su avance en `cursor_fase`.
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { LOTE_RANGOS_HOLM } from "./tipos.ts";

export const faseHolmOrdenar: Fase = {
  nombre: "holm_ordenar",
  siguiente: "holm_ajustar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const [fila] = await ctx.sql`select auditoria_holm_ordenar(${ctx.corrida.id}::uuid) as m`;
    return {
      terminada: true,
      cursor: null,
      cursorSiguiente: "0",
      pendientes: 0,
      conteo: { m: Number(fila.m) },
    };
  },
};

export const faseHolmAjustar: Fase = {
  nombre: "holm_ajustar",
  siguiente: "resumir",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const tamano = ctx.deps.loteHolm ?? LOTE_RANGOS_HOLM;
    const aplicado = ctx.corrida.cursorFase !== null && /^\d+$/.test(ctx.corrida.cursorFase)
      ? Number(ctx.corrida.cursorFase)
      : 0;
    const desde = aplicado + 1;
    const [fila] = await ctx.sql`
      select auditoria_holm_ajustar(${ctx.corrida.id}::uuid, ${desde}, ${desde + tamano - 1}) as faltan`;
    const faltan = Number(fila.faltan);
    // auditoria_holm_ajustar ya dejo en cursor_fase el ultimo rango aplicado
    const [c] = await ctx.sql`select cursor_fase from auditoria_corridas where id = ${ctx.corrida.id}::uuid`;
    registrar("info", "fase_holm_ajustar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "holm_ajustar",
      pendientes: faltan,
    }, ctx.deps.salidaRegistro);
    return { terminada: faltan === 0, cursor: c.cursor_fase as string, pendientes: faltan };
  },
};
