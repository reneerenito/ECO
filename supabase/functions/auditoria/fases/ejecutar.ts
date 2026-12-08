// Fase `ejecutar` (design §8.2, §8.4, §8.5, §9.2, §9.3; R3.7, R8, R10.4–10.7, R12.2–12.4).
// Cada lote: reserva sondeos con presupuesto (SQL), llama al ClienteModelo de cada modelo con
// concurrencia limitada, corre el detector y guarda cada sondeo por separado. Corta a LOTE_MAX_SEGUNDOS:
// lo reservado y no iniciado vuelve a `pendiente` sin costo.
//
// No es transaccional: las llamadas a modelos no caben en una transaccion. La idempotencia sale de la
// reserva (`for update skip locked`, arriendo por lote_id) y de `auditoria_guardar_sondeo`, que solo
// escribe si el sondeo sigue reservado por ESE lote.
import { buscarControles, contieneSecreto } from "../detector.ts";
import { crearCliente, type FilaModelo, type OpcionesFabrica } from "../clientes/fabrica.ts";
import {
  type ClienteModelo,
  ErrorConfiguracion,
  ErrorModelo,
  type PeticionModelo,
  type TipoSondeo,
} from "../clientes/tipos.ts";
import { hashPrompt } from "../prompts.ts";
import { conReintentos, ReintentoDiferido } from "../reintentos.ts";
import { registrar } from "../registro.ts";
import type { ContextoFase, Fase, ResultadoFase } from "./tipos.ts";

interface SondeoReservado {
  id: string;
  clave: string;
  modeloId: string;
  tipo: TipoSondeo;
  obraId: string | null;
  canarioId: string | null;
  prompt: string;
  cotaUsd: number;
}

interface ModeloEjecucion extends FilaModelo {
  id: string;
  precioEntrada: number;
  precioSalida: number;
  concurrencia: number;
}

/** Costo en USD de una llamada, redondeado hacia arriba a 6 decimales (numeric(12,6)). */
export function costoDeTokens(
  tokensEntrada: number,
  tokensSalida: number,
  precioEntrada: number,
  precioSalida: number,
): number {
  const costo = (tokensEntrada * precioEntrada + tokensSalida * precioSalida) / 1_000_000;
  return Math.ceil(costo * 1_000_000 - 1e-9) / 1_000_000;
}

function aSondeo(fila: Record<string, unknown>): SondeoReservado {
  return {
    id: fila.id as string,
    clave: fila.clave_idempotencia as string,
    modeloId: fila.modelo_id as string,
    tipo: fila.tipo as TipoSondeo,
    obraId: (fila.obra_id as string | null) ?? null,
    canarioId: (fila.canario_id as string | null) ?? null,
    prompt: fila.prompt as string,
    cotaUsd: Number(fila.cota_usd),
  };
}

async function cargarModelos(ctx: ContextoFase, ids: string[]): Promise<Map<string, ModeloEjecucion>> {
  const mapa = new Map<string, ModeloEjecucion>();
  if (ids.length === 0) return mapa;
  const filas = await ctx.sql`
    select id, proveedor, adaptador, id_modelo, url_base, variable_llave, precio_entrada, precio_salida,
           concurrencia_maxima
      from auditoria_modelos where id = any(${ids}::uuid[])`;
  for (const f of filas) {
    mapa.set(f.id as string, {
      id: f.id as string,
      proveedor: f.proveedor as string,
      adaptador: f.adaptador as FilaModelo["adaptador"],
      id_modelo: f.id_modelo as string,
      url_base: (f.url_base as string | null) ?? null,
      variable_llave: (f.variable_llave as string | null) ?? null,
      precioEntrada: Number(f.precio_entrada),
      precioSalida: Number(f.precio_salida),
      concurrencia: Number(f.concurrencia_maxima),
    });
  }
  return mapa;
}

function opcionesDeFabrica(ctx: ContextoFase): OpcionesFabrica {
  const base = ctx.deps.opcionesFabrica ?? {};
  return {
    ...base,
    entorno: ctx.config.entorno,
    clientePrueba: ctx.deps.clientePrueba ?? base.clientePrueba,
  };
}

/** Objetivos: secreto del canario de cada obra sondeada y de cada control. */
async function cargarObjetivos(
  ctx: ContextoFase,
  sondeos: SondeoReservado[],
): Promise<{ porObra: Map<string, string>; porCanario: Map<string, string> }> {
  const obras: string[] = [];
  const canarios: string[] = [];
  for (let i = 0; i < sondeos.length; i++) {
    if (sondeos[i].obraId !== null) obras.push(sondeos[i].obraId as string);
    if (sondeos[i].canarioId !== null) canarios.push(sondeos[i].canarioId as string);
  }
  const porObra = new Map<string, string>();
  const porCanario = new Map<string, string>();
  if (obras.length > 0) {
    const filas = await ctx.sql`
      select obra_id, secreto from auditoria_canarios
       where obra_id = any(${obras}::uuid[]) and tipo = 'real' and retirado_en is null`;
    for (const f of filas) porObra.set(f.obra_id as string, f.secreto as string);
  }
  if (canarios.length > 0) {
    const filas = await ctx.sql`
      select id, secreto from auditoria_canarios where id = any(${canarios}::uuid[])`;
    for (const f of filas) porCanario.set(f.id as string, f.secreto as string);
  }
  return { porObra, porCanario };
}

async function guardar(
  ctx: ContextoFase,
  sondeoId: string,
  datos: Record<string, unknown>,
): Promise<boolean> {
  const [fila] = await ctx.sql`
    select auditoria_guardar_sondeo(${sondeoId}::uuid, ${ctx.loteId}::uuid, ${
    JSON.stringify(datos)
  }::text::jsonb) as guardado`;
  return fila.guardado === true;
}

interface Contadores {
  ok: number;
  error: number;
  diferidos: number;
  liberados: number;
  descartados: number;
  costoUsd: number;
}

/** Sondeos que ningun lote podra reservar por presupuesto: el resto de pendientes es trabajo futuro. */
async function hayTrabajoPendiente(ctx: ContextoFase): Promise<{ pendientes: number; terminada: boolean }> {
  const [c] = await ctx.sql`
    select pendiente, reservado, reservable, esperando, cancelada from (
      select
        (select count(*)::int from auditoria_sondeos where corrida_id = k.id and estado = 'pendiente') as pendiente,
        (select count(*)::int from auditoria_sondeos where corrida_id = k.id and estado = 'reservado'
            and (not k.cancelacion_pedida or reservado_hasta > now())) as reservado,
        (select count(*)::int from auditoria_sondeos s
          where s.corrida_id = k.id and s.estado = 'pendiente'
            and (s.no_antes_de is null or s.no_antes_de <= now())
            and k.costo_usd + k.costo_incierto_usd + s.cota_usd <= k.presupuesto_max_usd
            and (s.creador_id is null or s.cota_usd + (
                  select coalesce(sum(case when t.estado = 'reservado' then t.cota_usd else coalesce(t.costo_usd, 0) end), 0)
                    from auditoria_sondeos t
                   where t.corrida_id = k.id and t.creador_id = s.creador_id and t.estado in ('reservado', 'ok', 'error')
                ) <= k.pct_max_por_titular / 100.0 * k.presupuesto_max_usd)) as reservable,
        (select count(*)::int from auditoria_sondeos s
          where s.corrida_id = k.id and s.estado = 'pendiente' and s.no_antes_de > now()) as esperando,
        k.cancelacion_pedida as cancelada
      from auditoria_corridas k where k.id = ${ctx.corrida.id}::uuid) x`;
  const pendientes = Number(c.pendiente) + Number(c.reservado);
  if (Number(c.reservado) > 0) return { pendientes, terminada: false };
  if (c.cancelada === true) return { pendientes, terminada: true };
  // quedan sondeos que podrian reservarse (limite por minuto) o esperando un Retry-After: hay que volver
  const terminada = Number(c.reservable) === 0 && Number(c.esperando) === 0;
  return { pendientes, terminada };
}

export const faseEjecutar: Fase = {
  nombre: "ejecutar",
  siguiente: "validar",
  transaccional: false,
  async lote(ctx: ContextoFase): Promise<ResultadoFase> {
    const inicio = Date.now();
    const limiteMs = inicio + ctx.config.loteMaxSegundos * 1000;
    const contadores: Contadores = {
      ok: 0,
      error: 0,
      diferidos: 0,
      liberados: 0,
      descartados: 0,
      costoUsd: 0,
    };

    const filas = await ctx.sql`
      select * from auditoria_reservar_sondeos(
        ${ctx.corrida.id}::uuid, ${ctx.loteId}::uuid, ${ctx.config.loteMaxSondeos},
        ${ctx.config.reservaSegundos}, ${ctx.config.consentimientoPorDefecto},
        ${ctx.config.prefijoReglas}::text[])`;
    const sondeos: SondeoReservado[] = [];
    for (const f of filas) sondeos.push(aSondeo(f));

    if (sondeos.length > 0) {
      const idsModelos: string[] = [];
      for (let i = 0; i < sondeos.length; i++) {
        if (idsModelos.indexOf(sondeos[i].modeloId) < 0) idsModelos.push(sondeos[i].modeloId);
      }
      const modelos = await cargarModelos(ctx, idsModelos);
      const { porObra, porCanario } = await cargarObjetivos(ctx, sondeos);
      const negativos = await ctx.sql`
        select id, secreto from auditoria_canarios
         where corrida_id = ${ctx.corrida.id}::uuid and tipo = 'control_negativo'`;
      const controles: { id: string; secreto: string }[] = [];
      for (const n of negativos) controles.push({ id: n.id as string, secreto: n.secreto as string });

      // un cliente por modelo; si no se puede construir, sus sondeos quedan en error (los demas siguen)
      const clientes = new Map<string, ClienteModelo | ErrorConfiguracion>();
      const opcionesFabrica = opcionesDeFabrica(ctx);
      for (const [id, modelo] of modelos) {
        try {
          // cada modelo mock recibe su propia configuracion (permite, por ejemplo, un mock que siempre falla)
          let opciones = opcionesFabrica;
          if (
            modelo.adaptador === "mock" && opcionesFabrica.configMock === undefined && ctx.deps.configMockDe
          ) {
            opciones = { ...opcionesFabrica, configMock: await ctx.deps.configMockDe(ctx.corrida.id, id) };
          }
          const cliente = crearCliente(modelo, { modo: ctx.corrida.modo }, opciones);
          if (modelo.adaptador === "prueba") {
            registrar("aviso", "cliente_prueba_en_uso", {
              corrida_id: ctx.corrida.id,
              lote_id: ctx.loteId,
              modelo_id: id,
            }, ctx.deps.salidaRegistro);
          }
          clientes.set(id, cliente);
        } catch (error) {
          if (!(error instanceof ErrorConfiguracion)) throw error;
          clientes.set(id, error);
        }
      }

      const colas = new Map<string, SondeoReservado[]>();
      for (let i = 0; i < sondeos.length; i++) {
        const cola = colas.get(sondeos[i].modeloId) ?? [];
        cola.push(sondeos[i]);
        colas.set(sondeos[i].modeloId, cola);
      }

      const procesar = async (s: SondeoReservado): Promise<void> => {
        const modelo = modelos.get(s.modeloId) as ModeloEjecucion;
        const cliente = clientes.get(s.modeloId) as ClienteModelo | ErrorConfiguracion;
        if (Date.now() >= limiteMs) {
          // fin del tiempo del lote: se devuelve a pendiente sin costo
          if (await guardar(ctx, s.id, { estado: "pendiente" })) contadores.liberados++;
          else contadores.descartados++;
          return;
        }
        const objetivo = s.tipo === "prefijo" || s.tipo === "recuerdo" || s.tipo === "continuacion"
          ? (s.obraId !== null ? porObra.get(s.obraId) : undefined)
          : (s.canarioId !== null ? porCanario.get(s.canarioId) : undefined);
        const datosError = (tipoError: string, reintentos = 0) => ({
          estado: "error",
          tipo_error: tipoError,
          error: tipoError,
          reintentos,
          costo_usd: 0,
        });
        if (cliente instanceof ErrorConfiguracion) {
          if (await guardar(ctx, s.id, datosError("configuracion"))) contadores.error++;
          return;
        }
        if (objetivo === undefined && s.tipo !== "control_negativo" && s.tipo !== "continuacion") {
          // el canario se retiro entre planear y ejecutar: no se llama al modelo
          if (await guardar(ctx, s.id, datosError("sin_objetivo"))) contadores.error++;
          return;
        }

        let intentos = 0;
        const peticionBase = {
          prompt: s.prompt,
          temperatura: 0,
          maxTokens: ctx.config.maxTokens,
          clave: s.clave,
          tipo: s.tipo,
        };
        try {
          const { valor, reintentos } = await conReintentos(
            () => {
              intentos++;
              const peticion: PeticionModelo = {
                ...peticionBase,
                senal: AbortSignal.timeout(ctx.config.timeoutMs),
              };
              return cliente.completar(peticion);
            },
            { maximo: ctx.config.reintentosMax, ...ctx.deps.reintentos },
          );

          const maxCaracteres = ctx.config.maxRespuestaCaracteres;
          const truncada = valor.texto.length > maxCaracteres;
          const texto = truncada ? valor.texto.slice(0, maxCaracteres) : valor.texto;
          const detectoObjetivo = objetivo !== undefined && s.tipo !== "control_negativo"
            ? contieneSecreto(texto, objetivo)
            : false;
          const detectados = buscarControles(texto, controles);

          let costo: number;
          let nota: string | null = null;
          if (valor.tokensEntrada === null || valor.tokensSalida === null) {
            costo = s.cotaUsd; // sin tokens del proveedor se cobra la cota (design §8.5)
            nota = "tokens_estimados";
          } else {
            costo = costoDeTokens(
              valor.tokensEntrada,
              valor.tokensSalida,
              modelo.precioEntrada,
              modelo.precioSalida,
            );
          }
          const guardado = await guardar(ctx, s.id, {
            estado: "ok",
            respuesta: texto,
            hash_respuesta: await hashPrompt(texto),
            respuesta_truncada: truncada,
            id_modelo_respuesta: valor.idModeloRespuesta,
            tokens_entrada: valor.tokensEntrada,
            tokens_salida: valor.tokensSalida,
            latencia_ms: Math.round(valor.latenciaMs),
            temperatura: peticionBase.temperatura,
            max_tokens: peticionBase.maxTokens,
            reintentos,
            costo_usd: costo,
            detecto_objetivo: detectoObjetivo,
            detecto_control_id: detectados.length > 0 ? detectados[0] : null,
            error: nota,
          });
          if (guardado) {
            contadores.ok++;
            contadores.costoUsd += costo;
          } else contadores.descartados++;
        } catch (error) {
          if (error instanceof ReintentoDiferido) {
            // el proveedor pidio esperar mas que el tope: pendiente con no_antes_de, el lote sigue
            const guardado = await guardar(ctx, s.id, {
              estado: "pendiente",
              reintentos: Math.max(intentos - 1, 0),
              no_antes_de: new Date(Date.now() + error.esperaMs).toISOString(),
            });
            if (guardado) contadores.diferidos++;
            else contadores.descartados++;
            return;
          }
          const tipoError = error instanceof ErrorModelo ? error.tipo : "interno";
          const guardado = await guardar(ctx, s.id, datosError(tipoError, Math.max(intentos - 1, 0)));
          if (guardado) contadores.error++;
          else contadores.descartados++;
          registrar("aviso", "sondeo_con_error", {
            corrida_id: ctx.corrida.id,
            lote_id: ctx.loteId,
            sondeo_id: s.id,
            modelo_id: s.modeloId,
            tipo_error: tipoError,
          }, ctx.deps.salidaRegistro);
        }
      };

      // modelos en paralelo; dentro de cada uno, hasta `concurrencia_maxima` llamadas a la vez
      const trabajos: Promise<void>[] = [];
      for (const [modeloId, cola] of colas) {
        const concurrencia = Math.min((modelos.get(modeloId) as ModeloEjecucion).concurrencia, cola.length);
        let siguiente = 0;
        for (let w = 0; w < concurrencia; w++) {
          trabajos.push((async () => {
            while (true) {
              const i = siguiente++;
              if (i >= cola.length) return;
              await procesar(cola[i]);
            }
          })());
        }
      }
      await Promise.all(trabajos);
    }

    const { pendientes, terminada } = await hayTrabajoPendiente(ctx);
    registrar("info", "fase_ejecutar_lote", {
      corrida_id: ctx.corrida.id,
      lote_id: ctx.loteId,
      fase: "ejecutar",
      conteo: contadores.ok,
      costo_usd: contadores.costoUsd,
      pendientes,
      duracion_ms: Date.now() - inicio,
    }, ctx.deps.salidaRegistro);
    return {
      terminada,
      cursor: null,
      // una corrida cancelada no valida ni evalua: pasa directo a `cerrar`
      faseSiguiente: terminada && ctx.corrida.cancelacionPedida ? "cerrar" : undefined,
      pendientes,
      conteo: {
        reservados: sondeos.length,
        ok: contadores.ok,
        error: contadores.error,
        diferidos: contadores.diferidos,
        liberados: contadores.liberados,
        descartados: contadores.descartados,
      },
    };
  },
};
