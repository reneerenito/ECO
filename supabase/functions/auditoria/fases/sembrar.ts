// Fase `sembrar` (design §7.2 y §9.2; R1, R15.3). Cada lote:
//  1. retira hasta `loteMaxSondeos` canarios con retiro pedido o de titulares sin consentimiento;
//  2. siembra hasta `loteMaxSondeos` obras (cursor = obra_id) de titulares con consentimiento.
// La siembra de cada obra es atomica e idempotente (funciones SQL de la migracion 0450).
import { codigoSql, conPuntoDeGuardado, type Ejecutor, rpcPostgres } from "../bd.ts";
import { entropiaBits, generarSecreto } from "../canarios.ts";
import { type ContextoPrompts, textoCanarioDeObra } from "../prompts.ts";
import { registrar } from "../registro.ts";
import { SembradorPublicado } from "../sembrador.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";
import { UUID_NULO } from "./tipos.ts";

const INTENTOS_SECRETO = 3;

interface ObraASembrar {
  id: string;
  titulo: string;
  idioma: string | null;
  /** `publicado` si el titular eligio ese modo (solo cuenta en corridas real) [EXTENSION]. */
  modoSiembra: string;
}

async function obrasASembrar(ctx: ContextoFase, desde: string, limite: number): Promise<ObraASembrar[]> {
  const filas = await ctx.sql`
    select o.id, o.titulo, o.idioma,
           coalesce((select pr.modo_siembra::text from auditoria_preferencias pr where pr.creador_id = o.creador_id),
                    'servido') as modo_siembra
      from obras o
     where o.id > ${desde}::uuid
       and o.tipo = 'texto' and o.estado = 'lista' and o.regla <> 'prohibido'
       and auditoria_consentimiento(o.creador_id, ${ctx.config.consentimientoPorDefecto})
       and not exists (
             select 1 from auditoria_canarios c
              where c.obra_id = o.id and c.tipo = 'real' and c.retirado_en is null and c.sembrado
                and (${ctx.corrida.modo} = 'simulado' or c.siembra in ('servido', 'publicado')))
     order by o.id
     limit ${limite}`;
  const salida: ObraASembrar[] = [];
  for (const fila of filas) {
    salida.push({
      id: fila.id as string,
      titulo: fila.titulo as string,
      idioma: (fila.idioma as string) ?? null,
      modoSiembra: fila.modo_siembra as string,
    });
  }
  return salida;
}

/** Obras con canario activo que deben retirarse: retiro pedido o titular sin consentimiento. */
async function obrasARetirar(ctx: ContextoFase, limite: number): Promise<string[]> {
  const filas = await ctx.sql`
    select c.obra_id
      from auditoria_canarios c
     where c.tipo = 'real' and c.retirado_en is null and c.error is null
       and (c.retiro_pedido or not auditoria_consentimiento(c.creador_id, ${ctx.config.consentimientoPorDefecto}))
     order by c.id
     limit ${limite}`;
  const salida: string[] = [];
  for (const fila of filas) salida.push(fila.obra_id as string);
  return salida;
}

async function contarPendientes(ctx: ContextoFase, desde: string): Promise<number> {
  const [sembrar] = await ctx.sql`
    select count(*)::int as n
      from obras o
     where o.id > ${desde}::uuid
       and o.tipo = 'texto' and o.estado = 'lista' and o.regla <> 'prohibido'
       and auditoria_consentimiento(o.creador_id, ${ctx.config.consentimientoPorDefecto})
       and not exists (
             select 1 from auditoria_canarios c
              where c.obra_id = o.id and c.tipo = 'real' and c.retirado_en is null and c.sembrado
                and (${ctx.corrida.modo} = 'simulado' or c.siembra in ('servido', 'publicado')))`;
  const [retirar] = await ctx.sql`
    select count(*)::int as n
      from auditoria_canarios c
     where c.tipo = 'real' and c.retirado_en is null and c.error is null
       and (c.retiro_pedido or not auditoria_consentimiento(c.creador_id, ${ctx.config.consentimientoPorDefecto}))`;
  return Number(sembrar.n) + Number(retirar.n);
}

export const faseSembrar: Fase = {
  nombre: "sembrar",
  siguiente: "planear",
  transaccional: true,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const conteo: Record<string, number> = { retiradas: 0, sembradas: 0, omitidas: 0, existentes: 0 };
    const limite = ctx.config.loteMaxSondeos;
    const rpc = rpcPostgres(ctx.sql);
    const sembradorRetiro = ctx.deps.fabricaSembrador(rpc, ctx.corrida.modo);

    // 1. retiros
    const aRetirar = await obrasARetirar(ctx, limite);
    for (let i = 0; i < aRetirar.length; i++) {
      const r = await sembradorRetiro.retirar(aRetirar[i]);
      if (r.estado === "retirado") {
        conteo.retiradas++;
      } else if (r.canarioId !== null) {
        // contenido_modificado ya deja `error`; en otro caso lo marcamos para no repetirlo
        await ctx.sql`
          update auditoria_canarios set error = coalesce(error, ${"retiro_" + r.estado})
           where id = ${r.canarioId}::uuid`;
      }
    }

    // 2. siembra
    const cursor = ctx.corrida.cursorFase ?? UUID_NULO;
    const obras = await obrasASembrar(ctx, cursor, limite);
    const ctxPrompts: ContextoPrompts = {
      catalogo: ctx.catalogo,
      idiomaPorDefecto: ctx.config.idiomaPorDefecto,
      secretosProhibidos: [],
    };
    let ultima = cursor;
    for (let i = 0; i < obras.length; i++) {
      const obra = obras[i];
      ultima = obra.id;
      let hecho = false;
      for (let intento = 0; intento < INTENTOS_SECRETO && !hecho; intento++) {
        const secreto = generarSecreto();
        const texto = textoCanarioDeObra(ctxPrompts, obra.id, obra.titulo, obra.idioma, secreto);
        try {
          const resultado = await conPuntoDeGuardado(
            ctx.sql,
            (e: Ejecutor) =>
              (ctx.corrida.modo === "real" && obra.modoSiembra === "publicado"
                ? new SembradorPublicado(rpcPostgres(e))
                : ctx.deps.fabricaSembrador(rpcPostgres(e), ctx.corrida.modo)).sembrar(obra.id, {
                  textoCanario: texto.texto,
                  secreto,
                  entropiaBits: entropiaBits(secreto),
                  idioma: texto.idioma,
                }),
          );
          hecho = true;
          if (resultado.estado === "sembrado") conteo.sembradas++;
          else if (resultado.estado === "existente") conteo.existentes++;
          else conteo.omitidas++;
        } catch (error) {
          // 23505: el secreto ya existia (restriccion unica); se genera otro (R1.2)
          if (codigoSql(error) !== "23505" || intento === INTENTOS_SECRETO - 1) throw error;
        }
      }
    }

    const terminada = obras.length < limite && aRetirar.length < limite;
    const pendientes = terminada ? 0 : await contarPendientes(ctx, ultima);
    registrar("info", "fase_sembrar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "sembrar",
      conteo: conteo.sembradas,
      pendientes,
    }, ctx.deps.salidaRegistro);
    return { terminada, cursor: terminada ? null : ultima, pendientes, conteo };
  },
};
