// Fase `publicar` (design §3, §9.2; R4.2, R7.2). `auditoria_publicar_corrida` escribe en `auditorias` solo
// en modo `real`, por lotes de 500, y al final marca `visible_titular` y pasa la fase a `terminada`.
// En `simulado` solo termina la corrida: no escribe en `auditorias` ni marca `visible_titular`.
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";

export const LOTE_PUBLICAR = 500;

export const fasePublicar: Fase = {
  nombre: "publicar",
  siguiente: "terminada",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const [fila] = await ctx.sql`
      select auditoria_publicar_corrida(${ctx.corrida.id}::uuid, ${LOTE_PUBLICAR}) as faltan`;
    const faltan = Number(fila.faltan);
    registrar("info", "fase_publicar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "publicar",
      pendientes: faltan,
    }, ctx.deps.salidaRegistro);
    return { terminada: faltan === 0, cursor: null, pendientes: faltan };
  },
};
