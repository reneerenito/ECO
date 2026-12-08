// Fase `evaluar` (design §6.2, §6.4; R5.2–5.3). Hasta LOTE_PRUEBAS_EVALUAR pruebas por lote (cursor = id).
// Por prueba (obra, modelo): n = sondeos `ok` de tipo prefijo o recuerdo, k = los que detectaron el secreto,
// y P(X >= k | n, p0) con la binomial exacta en espacio logaritmico. p0 sale de AUDITORIA_MAX_RESPUESTA_CARACTERES.
// Las pruebas de un modelo invalido y las que no tienen sondeos validos conservan p = 1 (no cuentan
// como evidencia ni inflan a las demas en la familia de Holm).
import { cotaP0, logBinomialCola, VERSION_METODOLOGIA } from "../estadistica.ts";
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { LOTE_PRUEBAS_EVALUAR, UUID_NULO } from "./tipos.ts";
import { validezDeModelos } from "./validar.ts";

export const faseEvaluar: Fase = {
  nombre: "evaluar",
  siguiente: "holm_ordenar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const cursor = ctx.corrida.cursorFase ?? UUID_NULO;
    const logP0 = Math.log(cotaP0(ctx.config.maxRespuestaCaracteres));
    const validez = await validezDeModelos(ctx.sql, ctx.corrida.id);
    const invalidos = new Set<string>();
    for (let i = 0; i < validez.length; i++) {
      if (!validez[i].positivoValido || !validez[i].negativosLimpios) invalidos.add(validez[i].modeloId);
    }

    const pruebas = await ctx.sql`
      select r.id, r.modelo_id,
             count(s.id) filter (where s.estado = 'ok' and s.tipo in ('prefijo', 'recuerdo'))::int as n,
             count(s.id) filter (where s.estado = 'ok' and s.tipo in ('prefijo', 'recuerdo')
                                   and s.detecto_objetivo is true)::int as k
        from auditoria_resultados r
        left join auditoria_sondeos s on s.resultado_id = r.id
       where r.corrida_id = ${ctx.corrida.id}::uuid and r.prueba = 'exacta' and r.id > ${cursor}::uuid
       group by r.id, r.modelo_id
       order by r.id
       limit ${LOTE_PRUEBAS_EVALUAR}`;

    let ultimo = cursor;
    let evaluadas = 0;
    for (let i = 0; i < pruebas.length; i++) {
      const p = pruebas[i];
      ultimo = p.id as string;
      const n = Number(p.n);
      const k = Number(p.k);
      let logCrudo = 0;
      if (n > 0 && !invalidos.has(p.modelo_id as string)) {
        logCrudo = logBinomialCola(k, n, Math.exp(logP0));
        evaluadas++;
      }
      await ctx.sql`
        update auditoria_resultados
           set n_sondeos = ${n}, k_detecciones = ${k}, log_p0 = ${logP0},
               log_p_crudo = ${logCrudo}, p_crudo = ${Math.exp(logCrudo)},
               version_metodologia = ${VERSION_METODOLOGIA},
               evaluado_en = ${n > 0 ? new Date().toISOString() : null}::timestamptz
         where id = ${ultimo}::uuid`;
    }

    const terminada = pruebas.length < LOTE_PRUEBAS_EVALUAR;
    registrar("info", "fase_evaluar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "evaluar",
      conteo: pruebas.length,
      pendientes: terminada ? 0 : 1,
    }, ctx.deps.salidaRegistro);
    return {
      terminada,
      cursor: terminada ? null : ultimo,
      pendientes: terminada ? 0 : 1,
      conteo: { pruebas: pruebas.length, evaluadas },
    };
  },
};
