// Manejador HTTP de la Edge Function `auditoria` (design §10, §13). Se separa de `index.ts` para poder
// probarlo con objetos Request sin levantar un servidor. Toda ruta protegida exige `x-eco-ingesta-key`,
// comparada en tiempo constante. Ninguna respuesta incluye secretos, prompts ni respuestas de modelos.
import { CORS, error, igualesSeguro, json } from "../_shared/http.ts";
import { alertasPendientes, marcarAtendida } from "./alertas.ts";
import { cargarCatalogo, type Ejecutor, rpcPostgres } from "./bd.ts";
import { llavesFaltantes, type ResultadoConfig } from "./config.ts";
import { VERSION_METODOLOGIA } from "./estadistica.ts";
import { crearOExistente, detalleCorrida, ErrorCorrida } from "./corridas.ts";
import {
  darDeBajaDelCorreo,
  prepararLote,
  registrarResultado,
  validarPeticionLote,
  verificarTokenBaja,
} from "./envios.ts";
import { ErrorConfiguracion } from "./clientes/tipos.ts";
import { crearMotor } from "./fases/motor.ts";
import { faseSembrar } from "./fases/sembrar.ts";
import { type ContextoFase, type DepsMotor, ErrorMotor, UUID_NULO } from "./fases/tipos.ts";
import { renderizar } from "./plantillas.ts";
import { registrar } from "./registro.ts";
import type { ModoCorrida } from "./seleccion.ts";

export interface DepsServidor {
  resultadoConfig: ResultadoConfig;
  /** Lee una variable de entorno (para saber si la llave de cada modelo esta configurada). Por defecto Deno.env. */
  leerVariable?: (nombre: string) => string | undefined;
  sql: Ejecutor;
  /** Resto de las dependencias del motor (sembrador, clientes, mock). `sql` y `config` los pone el manejador. */
  motor: Omit<DepsMotor, "sql" | "config">;
  /** Devuelve el id del usuario de Auth si el JWT es valido; si no, null. Solo lo usa `canarios/nota`. */
  verificarJwt?: (token: string) => Promise<string | null>;
}

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function leerCuerpo(req: Request): Promise<Record<string, unknown>> {
  const texto = await req.text();
  if (texto.trim() === "") return {};
  try {
    const valor = JSON.parse(texto);
    if (valor === null || typeof valor !== "object" || Array.isArray(valor)) throw new Error("no objeto");
    return valor as Record<string, unknown>;
  } catch {
    throw new ErrorCorrida(400, "parametro_invalido", "El cuerpo debe ser un objeto JSON.");
  }
}

/** Parte de la ruta que sigue al segmento `auditoria`, por ejemplo `/corridas/{id}/avanzar`. */
export function rutaRelativa(url: string): string {
  const ruta = new URL(url).pathname.replace(/\/+$/, "");
  const i = ruta.indexOf("/auditoria");
  if (i < 0) return ruta === "" ? "/" : ruta;
  const resto = ruta.slice(i + "/auditoria".length);
  return resto === "" ? "/" : resto;
}

export function crearManejador(deps: DepsServidor): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method === "GET" && rutaRelativa(req.url) === "/salud") return await salud(req, deps);
    const { config, faltantes, invalidas } = deps.resultadoConfig;
    if (config === null) {
      return error(500, "configuracion_invalida", "Falta configuracion en el servidor.", {
        faltantes,
        invalidas,
      });
    }
    if (req.method === "GET" && rutaRelativa(req.url) === "/baja") return await baja(req, deps, config);
    const nota = rutaRelativa(req.url).match(/^\/canarios\/nota\/([^/]+)$/);
    if (req.method === "GET" && nota) return await notaPublicado(req, deps, config, nota[1]);
    const llave = req.headers.get("x-eco-ingesta-key");
    if (llave === null || !igualesSeguro(llave, config.ingestaSecret)) {
      return error(401, "no_autenticado", "Falta la llave de ingesta o no es valida.");
    }

    const ruta = rutaRelativa(req.url);
    const depsMotor: DepsMotor = { ...deps.motor, sql: deps.sql, config };
    try {
      let m: RegExpMatchArray | null;

      if (req.method === "POST" && ruta === "/corridas") {
        const cuerpo = await leerCuerpo(req);
        const semilla = cuerpo.semilla === undefined || cuerpo.semilla === null
          ? null
          : Number(cuerpo.semilla);
        const { corrida, creada } = await crearOExistente(
          deps.sql,
          config,
          {
            periodo: String(cuerpo.periodo ?? ""),
            modo: String(cuerpo.modo ?? "") as ModoCorrida,
            semilla,
          },
          {
            ...deps.motor.opcionesFabrica,
            clientePrueba: deps.motor.clientePrueba ?? deps.motor.opcionesFabrica?.clientePrueba,
          },
        );
        return json({ creada, corrida }, creada ? 201 : 200);
      }

      m = ruta.match(/^\/corridas\/([^/]+)$/);
      if (req.method === "GET" && m) {
        return json(await detalleCorrida(deps.sql, idValido(m[1])));
      }

      m = ruta.match(/^\/corridas\/([^/]+)\/metricas$/);
      if (req.method === "GET" && m) {
        // T35 [EXTENSION]: lectura de la vista auditoria_metricas (solo service_role) por corrida
        const id = idValido(m[1]);
        await detalleCorrida(deps.sql, id); // 404 si no existe
        const filas = await deps.sql`
          select * from auditoria_metricas where corrida_id = ${id}::uuid order by proveedor, id_modelo`;
        const modelos: Record<string, unknown>[] = [];
        for (const f of filas) {
          modelos.push({
            modelo_id: f.modelo_id,
            modelo: `${f.proveedor}/${f.id_modelo}`,
            sondeos: {
              total: Number(f.sondeos),
              pendiente: Number(f.sondeos_pendiente),
              reservado: Number(f.sondeos_reservado),
              ok: Number(f.sondeos_ok),
              error: Number(f.sondeos_error),
              omitido: Number(f.sondeos_omitido),
              cancelado: Number(f.sondeos_cancelado),
            },
            costo_usd: Number(f.costo_usd),
            latencia_p50_ms: f.latencia_p50_ms === null ? null : Number(f.latencia_p50_ms),
            latencia_p95_ms: f.latencia_p95_ms === null ? null : Number(f.latencia_p95_ms),
            errores_por_tipo: f.errores_por_tipo,
          });
        }
        return json({ corrida_id: id, modelos });
      }

      m = ruta.match(/^\/corridas\/([^/]+)\/cancelar$/);
      if (req.method === "POST" && m) {
        const id = idValido(m[1]);
        const filas = await deps.sql`
          update auditoria_corridas set cancelacion_pedida = true
           where id = ${id}::uuid and fase <> 'terminada' and estado not in ('fallida', 'cancelada')
          returning id`;
        if (filas.length === 0) {
          const d = await detalleCorrida(deps.sql, id); // 404 si no existe
          if (d.estado === "cancelada") return json({ ...d, cancelacion_pedida: true });
          return error(409, "corrida_no_cancelable", `La corrida esta ${d.estado} en fase ${d.fase}.`);
        }
        registrar("info", "corrida_cancelacion_pedida", { corrida_id: id });
        return json({ ...(await detalleCorrida(deps.sql, id)), cancelacion_pedida: true });
      }

      m = ruta.match(/^\/corridas\/([^/]+)\/avanzar$/);
      if (req.method === "POST" && m) {
        const id = idValido(m[1]);
        try {
          const r = await crearMotor(depsMotor).avanzar(id);
          const d = await detalleCorrida(deps.sql, id);
          return json({
            fase: d.fase,
            fase_ejecutada: r.fase,
            estado: d.estado,
            pendientes: r.pendientes,
            terminada: d.terminada,
          });
        } catch (e) {
          if (e instanceof ErrorMotor && e.codigo === "corrida_terminada") {
            // repetir `avanzar` sobre una corrida terminada no hace nada ni llama a modelos
            const d = await detalleCorrida(deps.sql, id);
            if (d.terminada) return json({ fase: d.fase, estado: d.estado, pendientes: 0, terminada: true });
            return error(409, "corrida_no_avanzable", `La corrida esta ${d.estado}.`);
          }
          throw e;
        }
      }

      if (req.method === "POST" && ruta === "/canarios/sembrar") {
        const cuerpo = await leerCuerpo(req);
        const modo = String(cuerpo.modo ?? "real");
        if (modo !== "real" && modo !== "simulado") {
          throw new ErrorCorrida(400, "parametro_invalido", "modo debe ser real o simulado.");
        }
        if (modo === "simulado" && config.entorno === "produccion" && !config.permitirSimulado) {
          throw new ErrorCorrida(
            400,
            "modo_no_permitido",
            "El modo simulado esta deshabilitado en produccion.",
          );
        }
        const cursor = cuerpo.cursor === undefined || cuerpo.cursor === null ? null : String(cuerpo.cursor);
        if (cursor !== null && !PATRON_UUID.test(cursor)) {
          throw new ErrorCorrida(400, "parametro_invalido", "cursor no es valido.");
        }
        const r = await sembrarLote(deps, depsMotor, modo, cursor);
        return json(r);
      }

      if (req.method === "POST" && ruta === "/canarios/retirar") {
        const cuerpo = await leerCuerpo(req);
        const obraId = String(cuerpo.obra_id ?? "");
        if (!PATRON_UUID.test(obraId)) {
          throw new ErrorCorrida(400, "parametro_invalido", "obra_id debe ser un UUID.");
        }
        const [canario] = await deps.sql`
          select siembra from auditoria_canarios
           where obra_id = ${obraId}::uuid and tipo = 'real' and retirado_en is null`;
        const modo: ModoCorrida = canario && canario.siembra === "simulada" ? "simulado" : "real";
        const resultado = await depsMotor.fabricaSembrador(rpcPostgres(deps.sql), modo).retirar(obraId);
        return json({ estado: resultado.estado, embedding_pendiente: resultado.embeddingPendiente });
      }

      m = ruta.match(/^\/creadores\/([^/]+)\/borrar$/);
      if (req.method === "POST" && m) {
        return json(await borrarDatosDeCreador(deps.sql, depsMotor, idValido(m[1])));
      }

      if (req.method === "POST" && ruta === "/envios/lote") {
        const peticion = validarPeticionLote(await leerCuerpo(req));
        return json(await prepararLote(deps.sql, config, peticion));
      }

      m = ruta.match(/^\/envios\/([^/]+)\/resultado$/);
      if (req.method === "POST" && m) {
        const id = idValido(m[1]);
        const cuerpo = await leerCuerpo(req);
        if (typeof cuerpo.ok !== "boolean") {
          throw new ErrorCorrida(400, "parametro_invalido", "ok debe ser true o false.");
        }
        const texto = typeof cuerpo.error === "string" ? cuerpo.error : null;
        return json(await registrarResultado(deps.sql, id, cuerpo.ok, texto));
      }

      if (req.method === "POST" && ruta === "/retencion/purgar") {
        // usa AUDITORIA_RETENCION_DIAS de la configuracion; el cron de pg_cron usa 90 fijo (migracion 1300)
        const [r] = await deps.sql`select auditoria_purgar_retencion(${config.retencionDias}::int) as n`;
        registrar("info", "retencion_purgada", { conteo: Number(r.n) });
        return json({ purgados: Number(r.n), retencion_dias: config.retencionDias });
      }

      if (req.method === "GET" && ruta === "/alertas/pendientes") {
        return json({ alertas: await alertasPendientes(deps.sql) });
      }

      m = ruta.match(/^\/alertas\/([^/]+)\/atendida$/);
      if (req.method === "POST" && m) {
        return json(await marcarAtendida(deps.sql, idValido(m[1])));
      }

      return error(404, "ruta_no_encontrada", `${req.method} ${ruta} no existe.`);
    } catch (e) {
      if (e instanceof ErrorCorrida) return error(e.status, e.codigo, e.message);
      if (e instanceof ErrorMotor) {
        if (e.codigo === "lote_en_curso") return error(409, e.codigo, "Otra invocacion tiene la corrida.");
        if (e.codigo === "modo_no_permitido") return error(400, e.codigo, e.message);
        if (e.codigo === "corrida_inexistente") {
          return error(404, "corrida_no_encontrada", "La corrida no existe.");
        }
        return error(409, e.codigo, e.message);
      }
      if (e instanceof ErrorConfiguracion) return error(400, e.codigo, e.message);
      registrar("error", "error_inesperado", { estado: e instanceof Error ? e.name : "desconocido" });
      return error(500, "error_interno", "Error interno.");
    }
  };
}

/**
 * `GET /auditoria/baja?t=` (R9.7): ruta publica, sin llave de ingesta; la autoriza el token HMAC con vencimiento.
 * Pone `correo_activo = false` del titular del token. Repetirla es inocua.
 */
async function baja(
  req: Request,
  deps: DepsServidor,
  config: NonNullable<ResultadoConfig["config"]>,
): Promise<Response> {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const creadorId = await verificarTokenBaja(token, config.secretoBaja, Date.now() / 1000);
  if (creadorId === null) return error(400, "token_invalido", "El enlace de baja no es valido o ya vencio.");
  try {
    await darDeBajaDelCorreo(deps.sql, config, creadorId);
  } catch (e) {
    if (e instanceof ErrorCorrida) return error(e.status, e.codigo, e.message);
    registrar("error", "baja_fallida", { estado: e instanceof Error ? e.name : "desconocido" });
    return error(500, "error_interno", "Error interno.");
  }
  registrar("info", "baja_de_correo", { creador_id: creadorId });
  return json({
    estado: "baja_registrada",
    mensaje:
      "Listo: no recibiras mas el correo mensual de ECO. / Done: you will no longer receive ECO's monthly email.",
  });
}

/**
 * `GET /auditoria/canarios/nota/{obra}` [EXTENSION] (design §7.3; R1.13): con el JWT del dueno de la obra devuelve
 * la nota de instrucciones del modo `publicado` (plantilla `nota.publicado` en el idioma de la obra) con su canario.
 * Es la unica ruta que entrega un canario, y solo a su dueno. 401 sin JWT valido; 403 si la obra es de otro
 * titular (o no existe, para no revelar ids); 404 `nota_no_disponible` si la obra no tiene un canario publicado.
 */
async function notaPublicado(
  req: Request,
  deps: DepsServidor,
  config: NonNullable<ResultadoConfig["config"]>,
  obraId: string,
): Promise<Response> {
  if (!PATRON_UUID.test(obraId)) return error(400, "parametro_invalido", "obra debe ser un UUID.");
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const userId = token === "" || deps.verificarJwt === undefined ? null : await deps.verificarJwt(token);
  if (userId === null) return error(401, "no_autenticado", "Falta el token del titular.");
  try {
    const filas = await deps.sql`
      select o.id, o.titulo, o.idioma, o.creador_id, c.texto_canario, c.siembra
        from obras o
        join creadores t on t.id = o.creador_id
        left join auditoria_canarios c on c.obra_id = o.id and c.tipo = 'real' and c.retirado_en is null
       where o.id = ${obraId}::uuid and t.user_id = ${userId}::uuid`;
    if (filas.length === 0) return error(403, "prohibido", "La obra no es tuya.");
    const f = filas[0];
    if (f.siembra !== "publicado" || f.texto_canario === null) {
      return error(404, "nota_no_disponible", "La obra no tiene un canario en modo publicado.");
    }
    const catalogo = await cargarCatalogo(deps.sql);
    const { idioma } = catalogo.idiomaDePrompt((f.idioma as string | null) ?? null, config.idiomaPorDefecto);
    const plantilla = catalogo.resolver("nota.publicado", idioma, config.idiomaPorDefecto);
    const texto = renderizar(plantilla.texto, {
      titulo: f.titulo as string,
      canario: f.texto_canario as string,
    });
    registrar("info", "nota_publicado_entregada", { obra_id: obraId, creador_id: f.creador_id as string });
    return json({ obra_id: obraId, idioma: plantilla.idioma, canario: f.texto_canario, nota: texto });
  } catch (e) {
    registrar("error", "nota_fallida", { estado: e instanceof Error ? e.name : "desconocido" });
    return error(500, "error_interno", "Error interno.");
  }
}

function idValido(texto: string): string {
  if (!PATRON_UUID.test(texto)) throw new ErrorCorrida(400, "parametro_invalido", "El id no es un UUID.");
  return texto;
}

/** Un lote de siembra fuera de corrida: reutiliza la fase `sembrar` con una corrida de contexto. */
async function sembrarLote(
  deps: DepsServidor,
  depsMotor: DepsMotor,
  modo: ModoCorrida,
  cursor: string | null,
): Promise<Record<string, unknown>> {
  const catalogo = await cargarCatalogo(deps.sql);
  const r = await deps.sql.begin(async (tx) => {
    const ctx: ContextoFase = {
      sql: tx as unknown as Ejecutor,
      deps: depsMotor,
      config: depsMotor.config,
      corrida: {
        id: UUID_NULO,
        periodo: "0000-00",
        modo,
        estado: "en_curso",
        fase: "sembrar",
        alfa: depsMotor.config.alfa,
        semilla: 0,
        presupuestoMaxUsd: 0,
        pctMaxPorTitular: 0,
        costoUsd: 0,
        costoInciertoUsd: 0,
        cursorFase: cursor,
        cancelacionPedida: false,
        preregistradaEn: null,
      },
      loteId: crypto.randomUUID(),
      catalogo,
    };
    return await faseSembrar.lote(ctx);
  });
  return {
    terminada: r.terminada,
    pendientes: r.pendientes,
    cursor: r.cursor,
    sembradas: r.conteo?.sembradas ?? 0,
    retiradas: r.conteo?.retiradas ?? 0,
    omitidas: r.conteo?.omitidas ?? 0,
    existentes: r.conteo?.existentes ?? 0,
  };
}

/**
 * `GET /auditoria/salud` (design §10; R13.4). Sin llave valida: solo `estado` y `version`. Con llave: estado de la
 * base, validacion de la configuracion (solo NOMBRES de variables) y proveedores con `llave_configurada`, nunca
 * valores de llaves.
 */
async function salud(req: Request, deps: DepsServidor): Promise<Response> {
  const { config, faltantes, invalidas } = deps.resultadoConfig;
  const llave = req.headers.get("x-eco-ingesta-key");
  const conLlave = config !== null && llave !== null && igualesSeguro(llave, config.ingestaSecret);
  let bd = "ok";
  try {
    await deps.sql`select 1`;
  } catch {
    bd = "error";
  }
  const estado = config === null || bd !== "ok" ? "degradado" : "ok";
  const status = estado === "ok" ? 200 : 503;
  if (!conLlave) return json({ estado, version: VERSION_METODOLOGIA }, status);

  const leer = deps.leerVariable ?? ((n: string) => Deno.env.get(n));
  const filas = bd === "ok"
    ? await deps.sql`
        select proveedor, id_modelo, adaptador, activo, variable_llave from auditoria_modelos
         order by proveedor, id_modelo`
    : [];
  const proveedores: Record<string, unknown>[] = [];
  const activos: { variable_llave: string | null }[] = [];
  for (const f of filas) {
    const variable = (f.variable_llave as string | null) ?? null;
    const necesita = f.adaptador === "openai_compatible" || f.adaptador === "anthropic" ||
      f.adaptador === "gemini";
    const valor = variable === null ? undefined : leer(variable);
    proveedores.push({
      proveedor: f.proveedor,
      id_modelo: f.id_modelo,
      adaptador: f.adaptador,
      activo: f.activo === true,
      llave_configurada: necesita ? valor !== undefined && valor.trim() !== "" : null,
    });
    if (f.activo === true && necesita) activos.push({ variable_llave: variable });
  }
  const env: Record<string, string | undefined> = {};
  for (const a of activos) if (a.variable_llave) env[a.variable_llave] = leer(a.variable_llave);
  const llaves = llavesFaltantes(activos, env);
  return json({
    estado,
    version: VERSION_METODOLOGIA,
    bd,
    configuracion: {
      valida: config !== null,
      faltantes,
      invalidas,
      llaves_faltantes: llaves.faltantes,
      llaves_invalidas: llaves.invalidas,
    },
    proveedores,
  }, status);
}

/**
 * `POST /auditoria/creadores/{id}/borrar` (R15.7): borra los datos de auditoria del titular y retira sus canarios
 * de la copia servida. Idempotente. Si el titular tiene pruebas en una corrida en curso responde 409
 * `corrida_en_curso` sin borrar nada.
 */
async function borrarDatosDeCreador(
  sql: Ejecutor,
  depsMotor: DepsMotor,
  creadorId: string,
): Promise<Record<string, unknown>> {
  const [r] = await sql`select * from auditoria_borrar_datos_de_creador(${creadorId}::uuid)`;
  if (r.estado === "creador_inexistente") {
    throw new ErrorCorrida(404, "creador_no_encontrado", "El titular no existe.");
  }
  if (r.estado === "corrida_en_curso") {
    throw new ErrorCorrida(
      409,
      "corrida_en_curso",
      "El titular tiene pruebas en una corrida en curso; espera a que termine o cancelala y repite.",
    );
  }
  const canarios = await sql`
    select obra_id, siembra from auditoria_canarios
     where creador_id = ${creadorId}::uuid and tipo = 'real' and retirado_en is null and obra_id is not null
     order by id`;
  let retirados = 0;
  const noRetirados: string[] = [];
  for (const c of canarios) {
    const modo: ModoCorrida = c.siembra === "simulada" ? "simulado" : "real";
    const resultado = await depsMotor.fabricaSembrador(rpcPostgres(sql), modo).retirar(c.obra_id as string);
    if (resultado.estado === "retirado" || resultado.estado === "sin_canario") retirados++;
    else noRetirados.push(c.obra_id as string);
  }
  const [b] = await sql`select * from auditoria_borrar_canarios_retirados(${creadorId}::uuid)`;
  registrar("info", "datos_de_creador_borrados", { creador_id: creadorId, conteo: Number(r.resultados) });
  return {
    estado: noRetirados.length === 0 ? "borrado" : "borrado_con_pendientes",
    borrados: {
      preferencias: Number(r.preferencias),
      resultados: Number(r.resultados),
      sondeos: Number(r.sondeos),
      envios: Number(r.envios),
      auditorias: Number(r.auditorias),
      canarios: Number(b.borrados),
    },
    canarios_retirados: retirados,
    // obras cuyo fragmento cambio despues de sembrar: el canario no se pudo quitar y queda para revision manual
    obras_con_canario_no_retirado: noRetirados,
  };
}
