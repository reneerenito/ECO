// Fase `preregistrar` (design §3, R6). Una sola llamada: fija hash de prompts, conteos y fecha.
// Despues de esta fase no se agregan sondeos ni pruebas (triggers) y recien entonces se llama a modelos.
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";

export const fasePreregistrar: Fase = {
  nombre: "preregistrar",
  siguiente: "ejecutar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    await ctx.sql`select auditoria_preregistrar(${ctx.corrida.id}::uuid)`;
    return { terminada: true, cursor: null, pendientes: 0 };
  },
};
