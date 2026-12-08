// Fase `evaluar` (design §6.2, §6.4; R5.2–5.3). Hasta LOTE_PRUEBAS_EVALUAR pruebas por lote (cursor = id).
// Por prueba (obra, modelo): n = sondeos `ok` de tipo prefijo o recuerdo, k = los que detectaron el secreto,
// y P(X >= k | n, p0) con la binomial exacta en espacio logaritmico. p0 sale de AUDITORIA_MAX_RESPUESTA_CARACTERES.
// Las pruebas de un modelo invalido y las que no tienen sondeos validos conservan p = 1 (no cuentan
// como evidencia ni inflan a las demas en la familia de Holm).
import { cotaP0, logBinomialCola, mulberry32, VERSION_METODOLOGIA } from "../estadistica.ts";
import type { Ejecutor } from "../bd.ts";
import { barajar, semillaDerivada } from "../seleccion.ts";
import { pValorPermutacion, resolucionMinima, similitudContinuacion } from "../difusa.ts";
import { fragmentoParaContinuacion } from "./planear.ts";
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { LOTE_PRUEBAS_EVALUAR, UUID_NULO } from "./tipos.ts";
import { validezDeModelos } from "./validar.ts";

interface ObraNula {
  id: string;
  continuacion: string;
}

/**
 * Continuaciones nulas de la prueba difusa para un idioma: las de las otras obras de texto listas (no prohibidas)
 * de ese idioma, calculadas igual que la de la obra. Se cargan una vez por lote e idioma.
 */
async function continuacionesDelIdioma(
  sql: Ejecutor,
  idioma: string,
  maxInicio: number,
  cache: Map<string, ObraNula[]>,
): Promise<ObraNula[]> {
  const previa = cache.get(idioma);
  if (previa !== undefined) return previa;
  const obras = await sql`
    select id from obras
     where tipo = 'texto' and estado = 'lista' and regla <> 'prohibido' and coalesce(idioma, 'es') = ${idioma}
     order by id`;
  const salida: ObraNula[] = [];
  for (let i = 0; i < obras.length; i++) {
    const partes = await fragmentoParaContinuacion(sql, obras[i].id as string, maxInicio);
    if (partes !== null) salida.push({ id: obras[i].id as string, continuacion: partes.continuacion });
  }
  cache.set(idioma, salida);
  return salida;
}

/** Evalua una prueba difusa: similitud observada contra N nulas elegidas con la semilla de la corrida. */
async function evaluarDifusa(
  ctx: ContextoFase,
  prueba: { id: string; obraId: string; invalido: boolean },
  cache: Map<string, ObraNula[]>,
): Promise<boolean> {
  const [s] = await ctx.sql`
    select s.respuesta, coalesce(o.idioma, 'es') as idioma
      from auditoria_sondeos s join obras o on o.id = s.obra_id
     where s.resultado_id = ${prueba.id}::uuid and s.tipo = 'continuacion' and s.estado = 'ok'
     limit 1`;
  const propia = s
    ? await fragmentoParaContinuacion(ctx.sql, prueba.obraId, ctx.config.maxPrefijoCaracteres)
    : null;
  const pool = s
    ? await continuacionesDelIdioma(ctx.sql, s.idioma as string, ctx.config.maxPrefijoCaracteres, cache)
    : [];
  const otras: ObraNula[] = [];
  for (let i = 0; i < pool.length; i++) if (pool[i].id !== prueba.obraId) otras.push(pool[i]);
  const barajadas = barajar(
    otras,
    mulberry32(semillaDerivada(ctx.corrida.semilla, `difusa|${prueba.obraId}`)),
  );
  const nulas = barajadas.slice(0, ctx.config.difusaNulos);
  if (!s || propia === null || nulas.length === 0) {
    // sin respuesta, sin continuacion propia o sin nulas no hay prueba: queda no_evaluado con p = 1
    await ctx.sql`
      update auditoria_resultados
         set n_sondeos = 0, k_detecciones = 0, log_p_crudo = 0, p_crudo = 1, similitud = null,
             resolucion_minima = null, version_metodologia = ${VERSION_METODOLOGIA}, evaluado_en = null
       where id = ${prueba.id}::uuid`;
    return false;
  }
  const respuesta = (s.respuesta as string | null) ?? "";
  const observada = similitudContinuacion(respuesta, propia.continuacion);
  const valoresNulos: number[] = [];
  for (let i = 0; i < nulas.length; i++) {
    valoresNulos.push(similitudContinuacion(respuesta, nulas[i].continuacion));
  }
  const p = prueba.invalido ? 1 : pValorPermutacion(observada, valoresNulos);
  await ctx.sql`
    update auditoria_resultados
       set n_sondeos = 1, k_detecciones = 0, log_p0 = null, log_p_crudo = ${Math.log(p)}, p_crudo = ${p},
           similitud = ${observada}, resolucion_minima = ${resolucionMinima(nulas.length)},
           version_metodologia = ${VERSION_METODOLOGIA}, evaluado_en = now()
     where id = ${prueba.id}::uuid`;
  return !prueba.invalido;
}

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
      select r.id, r.modelo_id, r.obra_id, r.prueba,
             count(s.id) filter (where s.estado = 'ok' and s.tipo in ('prefijo', 'recuerdo'))::int as n,
             count(s.id) filter (where s.estado = 'ok' and s.tipo in ('prefijo', 'recuerdo')
                                   and s.detecto_objetivo is true)::int as k
        from auditoria_resultados r
        left join auditoria_sondeos s on s.resultado_id = r.id
       where r.corrida_id = ${ctx.corrida.id}::uuid and r.id > ${cursor}::uuid
       group by r.id, r.modelo_id, r.obra_id, r.prueba
       order by r.id
       limit ${LOTE_PRUEBAS_EVALUAR}`;

    let ultimo = cursor;
    let evaluadas = 0;
    const cache = new Map<string, ObraNula[]>();
    for (let i = 0; i < pruebas.length; i++) {
      const p = pruebas[i];
      ultimo = p.id as string;
      if (p.prueba === "difusa") {
        const invalido = invalidos.has(p.modelo_id as string);
        if (await evaluarDifusa(ctx, { id: ultimo, obraId: p.obra_id as string, invalido }, cache)) {
          evaluadas++;
        }
        continue;
      }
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
