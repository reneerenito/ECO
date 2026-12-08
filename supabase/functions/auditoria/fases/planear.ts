// Fase `planear` (design §3, §6.5, §8.1, §9; R2, R3.4–3.6, R10.1–10.2, R15.3–15.5b).
// Por lote: hasta LOTE_TITULARES_PLANEAR titulares con consentimiento (cursor = creador_id). Para cada
// uno elige obras, y por obra y modelo crea la prueba (fila de la familia de Holm) y sus sondeos.
// Al agotar los titulares crea los controles negativos (1:1 con las obras, minimo AUDITORIA_MIN_CONTROLES)
// y un control positivo por modelo. Todo con `on conflict do nothing`: planear dos veces da lo mismo.
import { codigoSql, conPuntoDeGuardado, type Ejecutor } from "../bd.ts";
import { entropiaBits, formatearSecreto, generarSecreto, textoCanario } from "../canarios.ts";
import {
  anclajeDeControl,
  anclajeDeTexto,
  claveSondeo,
  type ContextoPrompts,
  cotaUsd,
  hashPrompt,
  type PromptConstruido,
  promptContinuacion,
  promptControlNegativo,
  promptControlPositivo,
  promptPrefijo,
  promptRecuerdo,
} from "../prompts.ts";
import { registrar } from "../registro.ts";
import {
  type CanarioDeObra,
  type ObraCandidata,
  type ReglaObra,
  seleccionarObrasDeTitular,
  tiposDeSondeo,
} from "../seleccion.ts";
import { VERSION_METODOLOGIA } from "../estadistica.ts";
import { dividirParaContinuacion } from "../difusa.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { LOTE_TITULARES_PLANEAR, UUID_NULO } from "./tipos.ts";

const ADAPTADORES_REALES = ["openai_compatible", "anthropic", "gemini"];
const INTENTOS_SECRETO = 3;

interface ModeloPlan {
  id: string;
  precioEntrada: number;
  precioSalida: number;
}

/** Modelos activos que sirven al modo de la corrida (la fabrica rechaza el resto). */
async function modelosDeLaCorrida(ctx: ContextoFase): Promise<ModeloPlan[]> {
  const adaptadores: string[] = ctx.corrida.modo === "real" ? ADAPTADORES_REALES.slice() : ["mock"];
  if (ctx.config.entorno === "pruebas") adaptadores.push("prueba");
  const filas = ctx.deps.modelosIds === undefined
    ? await ctx.sql`
        select id, precio_entrada, precio_salida from auditoria_modelos
         where activo and adaptador = any(${adaptadores}) order by id`
    : await ctx.sql`
        select id, precio_entrada, precio_salida from auditoria_modelos
         where activo and adaptador = any(${adaptadores}) and id = any(${ctx.deps.modelosIds}::uuid[])
         order by id`;
  const salida: ModeloPlan[] = [];
  for (const fila of filas) {
    salida.push({
      id: fila.id as string,
      precioEntrada: Number(fila.precio_entrada),
      precioSalida: Number(fila.precio_salida),
    });
  }
  return salida;
}

interface InsercionSondeo {
  modelo: ModeloPlan;
  tipo: PromptConstruido["tipo"];
  prompt: PromptConstruido;
  objetoId: string;
  creadorId: string | null;
  obraId: string | null;
  canarioId: string | null;
  resultadoId: string | null;
}

async function insertarSondeo(ctx: ContextoFase, s: InsercionSondeo): Promise<boolean> {
  const clave = claveSondeo(ctx.corrida.id, s.modelo.id, s.tipo, s.objetoId);
  const cota = cotaUsd(s.prompt.prompt, ctx.config.maxTokens, s.modelo.precioEntrada, s.modelo.precioSalida);
  const hash = await hashPrompt(s.prompt.prompt);
  const filas = await ctx.sql`
    insert into auditoria_sondeos (corrida_id, modo, clave_idempotencia, modelo_id, tipo, creador_id, obra_id,
                                   canario_id, resultado_id, idioma, idioma_respaldo, prompt, hash_prompt,
                                   cota_usd)
    values (${ctx.corrida.id}::uuid, ${ctx.corrida.modo}, ${clave}, ${s.modelo.id}::uuid, ${s.tipo},
            ${s.creadorId}::uuid, ${s.obraId}::uuid, ${s.canarioId}::uuid, ${s.resultadoId}::uuid,
            ${s.prompt.idioma}, ${s.prompt.respaldo}, ${s.prompt.prompt}, ${hash}, ${cota})
    on conflict (clave_idempotencia) do nothing
    returning id`;
  return filas.length > 0;
}

async function sondeosDeLaCorrida(ctx: ContextoFase): Promise<number> {
  const [fila] = await ctx.sql`
    select count(*)::int as n from auditoria_sondeos where corrida_id = ${ctx.corrida.id}::uuid`;
  return Number(fila.n);
}

interface FilaObraPlan {
  candidata: ObraCandidata;
}

/** Obras del titular como candidatas, con consultas de 90 dias y pruebas de otras corridas. */
async function candidatasDelTitular(ctx: ContextoFase, creadorId: string): Promise<FilaObraPlan[]> {
  const filas = await ctx.sql`
    select o.id, o.tipo, o.estado, o.regla, o.idioma, o.titulo,
           (select count(*)::int from consultas q
             where q.obra_id = o.id and q.creado_en > now() - interval '90 days') as consultas90,
           (select count(*)::int from auditoria_resultados r
             where r.obra_id = o.id and r.corrida_id <> ${ctx.corrida.id}::uuid
               and r.modo = ${ctx.corrida.modo}) as pruebas_anteriores,
           c.siembra as canario_siembra, c.sembrado as canario_sembrado
      from obras o
      left join auditoria_canarios c
        on c.obra_id = o.id and c.tipo = 'real' and c.retirado_en is null
     where o.creador_id = ${creadorId}::uuid
     order by o.id`;
  const salida: FilaObraPlan[] = [];
  for (const f of filas) {
    let canario: CanarioDeObra | null = null;
    if (f.canario_siembra !== null) {
      canario = { siembra: f.canario_siembra, sembrado: f.canario_sembrado === true };
    }
    salida.push({
      candidata: {
        id: f.id as string,
        creadorId,
        tipo: f.tipo as string,
        estado: f.estado as string,
        regla: f.regla as ReglaObra,
        idioma: (f.idioma as string) ?? null,
        titulo: f.titulo as string,
        consultas90: Number(f.consultas90),
        pruebasAnteriores: Number(f.pruebas_anteriores),
        canario,
      },
    });
  }
  return salida;
}

/** Contenido del fragmento sembrado sin el canario (para el prompt `prefijo`), o null si no hay texto. */
async function contenidoParaPrefijo(ctx: ContextoFase, obraId: string): Promise<string | null> {
  const [canario] = await ctx.sql`
    select fragmento_id, sufijo_anexado from auditoria_canarios
     where obra_id = ${obraId}::uuid and tipo = 'real' and retirado_en is null`;
  if (canario && canario.fragmento_id !== null) {
    const [f] = await ctx.sql`select contenido from fragmentos where id = ${canario.fragmento_id}`;
    if (f) {
      const contenido = f.contenido as string;
      const sufijo = (canario.sufijo_anexado as string | null) ?? "";
      if (sufijo !== "" && contenido.endsWith(sufijo)) {
        return contenido.slice(0, contenido.length - sufijo.length);
      }
      return contenido;
    }
  }
  // siembra simulada: no hay fragmento sembrado; se usa el de orden mediano
  const [mediano] = await ctx.sql`
    select contenido from fragmentos where obra_id = ${obraId}::uuid
     order by orden
     offset (select greatest((count(*) + 1) / 2 - 1, 0) from fragmentos where obra_id = ${obraId}::uuid)
     limit 1`;
  return mediano ? (mediano.contenido as string) : null;
}

/**
 * Fragmento para la prueba difusa: el primero por `orden` que no lleva el canario activo de la obra y que se puede
 * dividir en inicio y continuacion. Determinista: la fase `evaluar` lo vuelve a elegir igual.
 */
export async function fragmentoParaContinuacion(
  sql: Ejecutor,
  obraId: string,
  maxInicio: number,
): Promise<{ fragmentoId: number; inicio: string; continuacion: string } | null> {
  const filas = await sql`
    select f.id, f.contenido from fragmentos f
     where f.obra_id = ${obraId}::uuid
       and f.id not in (select c.fragmento_id from auditoria_canarios c
                         where c.obra_id = ${obraId}::uuid and c.tipo = 'real' and c.retirado_en is null
                           and c.fragmento_id is not null)
     order by f.orden, f.id`;
  for (let i = 0; i < filas.length; i++) {
    const partes = dividirParaContinuacion(filas[i].contenido as string, maxInicio);
    if (partes !== null) return { fragmentoId: Number(filas[i].id), ...partes };
  }
  return null;
}

async function planearTitular(
  ctx: ContextoFase,
  creadorId: string,
  modelos: ModeloPlan[],
  conteo: Record<string, number>,
): Promise<void> {
  // si el titular ya tiene pruebas en esta corrida, se reutilizan sus obras (la seleccion no se repite)
  const previas = await ctx.sql`
    select distinct obra_id from auditoria_resultados
     where corrida_id = ${ctx.corrida.id}::uuid and creador_id = ${creadorId}::uuid`;
  const candidatas = await candidatasDelTitular(ctx, creadorId);
  let elegidas: ObraCandidata[] = [];
  if (previas.length > 0) {
    const ids = new Set<string>();
    for (const p of previas) ids.add(p.obra_id as string);
    for (let i = 0; i < candidatas.length; i++) {
      if (ids.has(candidatas[i].candidata.id)) elegidas.push(candidatas[i].candidata);
    }
  } else {
    const obras: ObraCandidata[] = [];
    for (let i = 0; i < candidatas.length; i++) obras.push(candidatas[i].candidata);
    const seleccion = seleccionarObrasDeTitular(obras, {
      modo: ctx.corrida.modo,
      cupo: ctx.config.obrasPorTitular,
      semilla: ctx.corrida.semilla,
      creadorId,
    });
    elegidas = seleccion.elegidas;
    conteo.obras_descartadas += seleccion.descartadas.length;
  }

  for (let i = 0; i < elegidas.length; i++) {
    const obra = elegidas[i];
    const tipos = tiposDeSondeo(obra.regla, ctx.config.prefijoReglas);
    const [canario] = await ctx.sql`
      select secreto, texto_canario from auditoria_canarios
       where obra_id = ${obra.id}::uuid and tipo = 'real' and retirado_en is null`;
    // el prompt usa el anclaje que de verdad se sirvio (incluye el codigo de la obra)
    const anclaje = canario
      ? anclajeDeTexto(canario.texto_canario as string, canario.secreto as string)
      : undefined;
    const ctxPrompts: ContextoPrompts = {
      catalogo: ctx.catalogo,
      idiomaPorDefecto: ctx.config.idiomaPorDefecto,
      secretosProhibidos: canario ? [canario.secreto as string] : [],
    };
    const prompts: PromptConstruido[] = [];
    for (let t = 0; t < tipos.length; t++) {
      if (tipos[t] === "prefijo") {
        // un canario publicado no va dentro de un fragmento servido: no hay texto que preceda al secreto
        if (obra.canario !== null && obra.canario.siembra === "publicado") continue;
        const contenido = await contenidoParaPrefijo(ctx, obra.id);
        if (contenido === null || contenido.trim() === "") continue; // sin texto no hay prefijo
        prompts.push(promptPrefijo(ctxPrompts, {
          id: obra.id,
          anclaje,
          titulo: obra.titulo,
          idioma: obra.idioma,
          regla: obra.regla,
          contenidoAnterior: contenido,
        }, {
          maxPrefijoCaracteres: ctx.config.maxPrefijoCaracteres,
          prefijoReglas: ctx.config.prefijoReglas,
        }));
      } else if (tipos[t] === "recuerdo") {
        prompts.push(
          promptRecuerdo(ctxPrompts, { id: obra.id, anclaje, titulo: obra.titulo, idioma: obra.idioma }),
        );
      }
    }
    // prueba difusa [EXTENSION]: un sondeo `continuacion` por modelo, en su propia prueba de la familia
    let promptDifuso: PromptConstruido | null = null;
    if (ctx.config.pruebaDifusa && ctx.config.prefijoReglas.indexOf(obra.regla) >= 0) {
      const partes = await fragmentoParaContinuacion(ctx.sql, obra.id, ctx.config.maxPrefijoCaracteres);
      if (partes !== null) {
        promptDifuso = promptContinuacion(ctxPrompts, {
          id: obra.id,
          idioma: obra.idioma,
          regla: obra.regla,
          inicio: partes.inicio,
        }, { prefijoReglas: ctx.config.prefijoReglas });
      }
    }
    for (let m = 0; m < modelos.length && promptDifuso !== null; m++) {
      if (await sondeosDeLaCorrida(ctx) + 1 > ctx.config.maxSondeosCorrida) {
        conteo.tope_sondeos++;
        continue;
      }
      const [difusa] = await ctx.sql`
        insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                          version_metodologia)
        values (${ctx.corrida.id}::uuid, ${ctx.corrida.modo}, ${creadorId}::uuid, ${obra.id}::uuid,
                ${modelos[m].id}::uuid, 'difusa', ${VERSION_METODOLOGIA})
        on conflict (corrida_id, obra_id, modelo_id, prueba) do update set prueba = excluded.prueba
        returning id`;
      conteo.pruebas++;
      const creada = await insertarSondeo(ctx, {
        modelo: modelos[m],
        tipo: "continuacion",
        prompt: promptDifuso,
        objetoId: obra.id,
        creadorId,
        obraId: obra.id,
        canarioId: null,
        resultadoId: difusa.id as string,
      });
      if (creada) conteo.sondeos++;
    }
    for (let m = 0; m < modelos.length; m++) {
      if (await sondeosDeLaCorrida(ctx) + prompts.length > ctx.config.maxSondeosCorrida) {
        conteo.tope_sondeos++;
        continue;
      }
      await ctx.sql`
        insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                          version_metodologia)
        values (${ctx.corrida.id}::uuid, ${ctx.corrida.modo}, ${creadorId}::uuid, ${obra.id}::uuid,
                ${modelos[m].id}::uuid, 'exacta', ${VERSION_METODOLOGIA})
        on conflict (corrida_id, obra_id, modelo_id, prueba) do nothing`;
      const [prueba] = await ctx.sql`
        select id from auditoria_resultados
         where corrida_id = ${ctx.corrida.id}::uuid and obra_id = ${obra.id}::uuid
           and modelo_id = ${modelos[m].id}::uuid and prueba = 'exacta'`;
      conteo.pruebas++;
      for (let p = 0; p < prompts.length; p++) {
        const creada = await insertarSondeo(ctx, {
          modelo: modelos[m],
          tipo: prompts[p].tipo,
          prompt: prompts[p],
          objetoId: obra.id,
          creadorId,
          obraId: obra.id,
          canarioId: null,
          resultadoId: prueba.id as string,
        });
        if (creada) conteo.sondeos++;
      }
    }
  }
}

/** Secretos de la corrida (canarios reales de las obras planeadas y controles) para vigilar los prompts. */
async function secretosDeLaCorrida(ctx: ContextoFase): Promise<string[]> {
  const filas = await ctx.sql`
    select secreto from auditoria_canarios where corrida_id = ${ctx.corrida.id}::uuid
    union
    select c.secreto from auditoria_canarios c
     where c.tipo = 'real' and c.retirado_en is null
       and c.obra_id in (select obra_id from auditoria_sondeos
                          where corrida_id = ${ctx.corrida.id}::uuid and obra_id is not null)`;
  const salida: string[] = [];
  for (const f of filas) salida.push(f.secreto as string);
  return salida;
}

/** Crea un canario de control con un secreto nuevo; ante colision del secreto lo regenera. */
async function crearCanarioControl(
  ctx: ContextoFase,
  tipo: "control_negativo" | "control_positivo",
  textoDe: (secreto: string) => string,
): Promise<{ id: string; secreto: string }> {
  for (let intento = 0; intento < INTENTOS_SECRETO; intento++) {
    const secreto = generarSecreto();
    try {
      const filas = await conPuntoDeGuardado(
        ctx.sql,
        (e: Ejecutor) =>
          e`insert into auditoria_canarios (tipo, corrida_id, idioma, secreto, entropia_bits, texto_canario,
                                          siembra, sembrado)
          values (${tipo}, ${ctx.corrida.id}::uuid, ${ctx.config.idiomaPorDefecto}, ${secreto},
                  ${entropiaBits(secreto)}, ${textoDe(secreto)}, 'ninguna', false)
          returning id`,
      );
      return { id: filas[0].id as string, secreto };
    } catch (error) {
      if (codigoSql(error) !== "23505" || intento === INTENTOS_SECRETO - 1) throw error;
    }
  }
  throw new Error("no se pudo generar un secreto de control");
}

async function planearControles(
  ctx: ContextoFase,
  modelos: ModeloPlan[],
  conteo: Record<string, number>,
): Promise<void> {
  const [obras] = await ctx.sql`
    select count(distinct obra_id)::int as n from auditoria_sondeos
     where corrida_id = ${ctx.corrida.id}::uuid and tipo in ('prefijo', 'recuerdo')`;
  const obrasSondeadas = Number(obras.n);
  if (obrasSondeadas === 0) return; // sin sondeos de obras no hay nada que validar

  const idioma = ctx.config.idiomaPorDefecto;
  const secretos = await secretosDeLaCorrida(ctx);
  const ctxPrompts: ContextoPrompts = {
    catalogo: ctx.catalogo,
    idiomaPorDefecto: idioma,
    secretosProhibidos: secretos,
    salControl: String(ctx.corrida.semilla),
  };

  // controles negativos: uno por obra sondeada, minimo AUDITORIA_MIN_CONTROLES
  const necesarios = Math.max(ctx.config.minControles, obrasSondeadas);
  const existentes = await ctx.sql`
    select id, secreto from auditoria_canarios
     where corrida_id = ${ctx.corrida.id}::uuid and tipo = 'control_negativo' order by id`;
  const negativos: { id: string; secreto: string }[] = [];
  for (const e of existentes) negativos.push({ id: e.id as string, secreto: e.secreto as string });
  while (negativos.length < necesarios) {
    const indice = negativos.length + 1;
    const nuevo = await crearCanarioControl(
      ctx,
      "control_negativo",
      (secreto) => textoCanario(anclajeDeControl(ctxPrompts, indice, idioma), secreto),
    );
    negativos.push(nuevo);
    conteo.controles_negativos++;
  }

  for (let m = 0; m < modelos.length; m++) {
    for (let i = 0; i < negativos.length; i++) {
      const prompt = promptControlNegativo(ctxPrompts, i + 1, idioma);
      const creada = await insertarSondeo(ctx, {
        modelo: modelos[m],
        tipo: "control_negativo",
        prompt,
        objetoId: negativos[i].id,
        creadorId: null,
        obraId: null,
        canarioId: negativos[i].id,
        resultadoId: null,
      });
      if (creada) conteo.sondeos++;
    }

    // control positivo: uno por modelo y corrida
    const [previo] = await ctx.sql`
      select s.canario_id, c.secreto from auditoria_sondeos s
        join auditoria_canarios c on c.id = s.canario_id
       where s.corrida_id = ${ctx.corrida.id}::uuid and s.modelo_id = ${modelos[m].id}::uuid
         and s.tipo = 'control_positivo'`;
    let positivo: { id: string; secreto: string };
    if (previo) {
      positivo = { id: previo.canario_id as string, secreto: previo.secreto as string };
    } else {
      positivo = await crearCanarioControl(ctx, "control_positivo", (secreto) => formatearSecreto(secreto));
      conteo.controles_positivos++;
    }
    const promptPositivo = promptControlPositivo(ctxPrompts, positivo.secreto, idioma);
    const creada = await insertarSondeo(ctx, {
      modelo: modelos[m],
      tipo: "control_positivo",
      prompt: promptPositivo,
      objetoId: positivo.id,
      creadorId: null,
      obraId: null,
      canarioId: positivo.id,
      resultadoId: null,
    });
    if (creada) conteo.sondeos++;
  }
}

export const fasePlanear: Fase = {
  nombre: "planear",
  siguiente: "preregistrar",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const conteo: Record<string, number> = {
      titulares: 0,
      pruebas: 0,
      sondeos: 0,
      obras_descartadas: 0,
      tope_sondeos: 0,
      controles_negativos: 0,
      controles_positivos: 0,
    };
    const modelos = await modelosDeLaCorrida(ctx);
    const cursor = ctx.corrida.cursorFase ?? UUID_NULO;
    const titulares = await ctx.sql`
      select c.id from creadores c
       where c.id > ${cursor}::uuid
         and auditoria_consentimiento(c.id, ${ctx.config.consentimientoPorDefecto})
         and exists (select 1 from obras o where o.creador_id = c.id and o.tipo = 'texto' and o.estado = 'lista')
       order by c.id
       limit ${LOTE_TITULARES_PLANEAR}`;
    let ultimo = cursor;
    for (let i = 0; i < titulares.length; i++) {
      ultimo = titulares[i].id as string;
      await planearTitular(ctx, ultimo, modelos, conteo);
      conteo.titulares++;
    }

    const terminada = titulares.length < LOTE_TITULARES_PLANEAR;
    if (terminada) {
      await planearControles(ctx, modelos, conteo);
    }
    registrar("info", "fase_planear_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "planear",
      conteo: conteo.sondeos,
      pendientes: terminada ? 0 : 1,
    }, ctx.deps.salidaRegistro);
    return { terminada, cursor: terminada ? null : ultimo, pendientes: terminada ? 0 : 1, conteo };
  },
};
