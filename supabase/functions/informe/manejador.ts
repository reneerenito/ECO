// Manejador de `GET /informe/v1/{creador}` (design §11; R8). Contrato: docs/auditoria/informe-contrato.md.
// Orden de evaluacion: parametros (400), autenticacion (401), propiedad y modo (403), existencia (404).
import { CORS, error, igualesSeguro } from "../_shared/http.ts";
import type { ResultadoConfig } from "../auditoria/config.ts";
import { VERSION_METODOLOGIA } from "../auditoria/estadistica.ts";
import { type ConsultasInforme, consultasInforme, type CursorInforme, type Db } from "./consultas.ts";

export const VERSION_CONTRATO = "1.0";
export const CLAVES_INFORME = [
  "informe.resumen.sin_hallazgos",
  "informe.resumen.hallazgos",
  "informe.resumen.inactiva",
  "informe.resumen.sin_obras",
  "informe.rotulo.simulacion",
  "limite.1",
  "limite.2",
  "limite.3",
  "limite.4",
  "limite.5",
  "limite.6",
  "limite.7",
];

export interface DepsInforme {
  resultadoConfig: ResultadoConfig;
  sql: Db;
  /** Devuelve el id del usuario de Auth si el JWT es valido; si no, null. */
  verificarJwt: (token: string) => Promise<string | null>;
  ahora?: () => Date;
}

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATRON_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const PATRON_IDIOMA = /^[a-z]{2}(-[A-Z]{2})?$/;

class ErrorInforme extends Error {
  constructor(public status: number, public codigo: string, mensaje: string) {
    super(mensaje);
  }
}

export function codificarCursor(creadorId: string, c: CursorInforme): string {
  const texto = JSON.stringify({ c: creadorId, o: c.obraId, m: c.modeloId });
  const bytes = new TextEncoder().encode(texto);
  let binario = "";
  for (let i = 0; i < bytes.length; i++) binario += String.fromCharCode(bytes[i]);
  return btoa(binario).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Decodifica el cursor; null si no decodifica o si pertenece a otro titular (el llamador responde 400). */
export function decodificarCursor(cursor: string, creadorId: string): CursorInforme | null {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
    const base64 = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const binario = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
    const datos = JSON.parse(new TextDecoder().decode(bytes));
    if (datos === null || typeof datos !== "object") return null;
    if (datos.c !== creadorId) return null;
    if (typeof datos.o !== "string" || !PATRON_UUID.test(datos.o)) return null;
    if (typeof datos.m !== "string" || !PATRON_UUID.test(datos.m)) return null;
    return { obraId: datos.o, modeloId: datos.m };
  } catch {
    return null;
  }
}

function sustituir(texto: string, valores: Record<string, string>): string {
  return texto.replace(/\{([a-z_]+)\}/g, (_c, nombre: string) => valores[nombre] ?? `{${nombre}}`);
}

export function crearManejadorInforme(deps: DepsInforme): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "GET") return error(405, "metodo_no_permitido", "Solo se admite GET.");
    const { config, faltantes, invalidas } = deps.resultadoConfig;
    if (config === null) {
      return error(500, "configuracion_invalida", "Falta configuracion en el servidor.", {
        faltantes,
        invalidas,
      });
    }
    try {
      const url = new URL(req.url);
      const ruta = url.pathname.replace(/\/+$/, "");
      const m = ruta.match(/\/informe(\/v1)?\/([^/]+)$/);
      if (!m) return error(404, "ruta_no_encontrada", "La ruta no existe.");
      const versionada = m[1] !== undefined;
      const creadorId = m[2];

      // 1. parametros
      if (!PATRON_UUID.test(creadorId)) {
        throw new ErrorInforme(400, "parametro_invalido", "creador debe ser un UUID.");
      }
      const mes = url.searchParams.get("mes");
      if (mes !== null && !PATRON_MES.test(mes)) {
        throw new ErrorInforme(400, "parametro_invalido", "mes debe ser AAAA-MM.");
      }
      const modoCrudo = url.searchParams.get("modo") ?? "real";
      if (modoCrudo !== "real" && modoCrudo !== "simulado") {
        throw new ErrorInforme(400, "parametro_invalido", "modo debe ser real o simulado.");
      }
      const modo: "real" | "simulado" = modoCrudo;
      const idiomaPedido = url.searchParams.get("idioma");
      if (idiomaPedido !== null && !PATRON_IDIOMA.test(idiomaPedido)) {
        throw new ErrorInforme(400, "parametro_invalido", "idioma no es valido.");
      }
      let limite = config.informeLimitePorDefecto;
      const limiteCrudo = url.searchParams.get("limite");
      if (limiteCrudo !== null) {
        const n = Number(limiteCrudo);
        if (!/^\d+$/.test(limiteCrudo) || n < 1 || n > config.informeLimiteMaximo) {
          throw new ErrorInforme(
            400,
            "parametro_invalido",
            `limite debe estar entre 1 y ${config.informeLimiteMaximo}.`,
          );
        }
        limite = n;
      }
      let cursor: CursorInforme | null = null;
      const cursorCrudo = url.searchParams.get("cursor");
      if (cursorCrudo !== null) {
        cursor = decodificarCursor(cursorCrudo, creadorId.toLowerCase());
        if (cursor === null) throw new ErrorInforme(400, "parametro_invalido", "cursor no es valido.");
      }

      // 2. autenticacion
      const q = consultasInforme(deps.sql, creadorId.toLowerCase());
      const llave = req.headers.get("x-eco-ingesta-key");
      let conJwt = false;
      if (llave !== null) {
        if (!igualesSeguro(llave, config.ingestaSecret)) {
          throw new ErrorInforme(401, "no_autenticado", "Falta el token o la llave de ingesta.");
        }
      } else {
        const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
        const userId = token === "" ? null : await deps.verificarJwt(token);
        if (userId === null) {
          throw new ErrorInforme(401, "no_autenticado", "Falta el token o la llave de ingesta.");
        }
        conJwt = true;
        // 3. propiedad
        const propio = await q.titularDeUsuario(userId);
        if (propio === null || propio !== creadorId.toLowerCase()) {
          throw new ErrorInforme(403, "prohibido", "No puedes ver el informe de otro titular.");
        }
      }

      // 4. modo
      if (modo === "simulado") {
        if (conJwt) throw new ErrorInforme(403, "modo_no_permitido", "Los titulares no ven simulaciones.");
        if (config.entorno === "produccion" && !config.permitirSimulado) {
          throw new ErrorInforme(
            400,
            "modo_no_permitido",
            "El modo simulado esta deshabilitado en produccion.",
          );
        }
      }

      // 5. existencia
      if (!(await q.existe())) throw new ErrorInforme(404, "creador_no_encontrado", "El titular no existe.");

      const cuerpo = await construirInforme(deps, q, {
        creadorId: creadorId.toLowerCase(),
        mes,
        modo,
        idiomaPedido,
        limite,
        cursor,
      });
      const cabeceras = new Headers({
        ...CORS,
        "Content-Type": "application/json; charset=utf-8",
      });
      if (!versionada) {
        cabeceras.set("Deprecation", "true");
        cabeceras.set("Link", `</functions/v1/informe/v1/${creadorId}>; rel="successor-version"`);
      }
      return new Response(JSON.stringify(cuerpo), { status: 200, headers: cabeceras });
    } catch (e) {
      if (e instanceof ErrorInforme) return error(e.status, e.codigo, e.message);
      console.error(
        JSON.stringify({ evento: "informe_error", nombre: e instanceof Error ? e.name : "desconocido" }),
      );
      return error(500, "error_interno", "Error interno.");
    }
  };
}

export interface Peticion {
  creadorId: string;
  mes: string | null;
  modo: "real" | "simulado";
  idiomaPedido: string | null;
  limite: number;
  cursor: CursorInforme | null;
}

export async function construirInforme(
  deps: DepsInforme,
  q: ConsultasInforme,
  p: Peticion,
): Promise<Record<string, unknown>> {
  const config = deps.resultadoConfig.config!;
  // idioma: el pedido, la preferencia del titular o el del servidor; si no tiene plantillas, el del servidor
  const preferido = await q.idiomaPreferido();
  let idioma = p.idiomaPedido ?? preferido ?? config.idiomaPorDefecto;
  let textos = await q.plantillas(idioma, CLAVES_INFORME);
  if (textos.size < CLAVES_INFORME.length) {
    idioma = config.idiomaPorDefecto;
    textos = await q.plantillas(idioma, CLAVES_INFORME);
  }
  const texto = (clave: string): string => textos.get(clave) ?? "";
  const limites: string[] = [];
  for (let i = 1; i <= 7; i++) limites.push(texto(`limite.${i}`));
  const rotulo = p.modo === "simulado" ? texto("informe.rotulo.simulacion") : null;
  const generadoEn = (deps.ahora ?? (() => new Date()))().toISOString();

  const activa = await q.consentimiento(config.consentimientoPorDefecto);
  if (!activa) {
    return {
      version_contrato: VERSION_CONTRATO,
      creador_id: p.creadorId,
      periodo: p.mes,
      modo: p.modo,
      rotulo,
      auditoria_activa: false,
      idioma,
      estado_corrida: null,
      modelos_sondeados: [],
      obras_auditadas: 0,
      detecciones: 0,
      umbral: config.alfa,
      alfa: config.alfa,
      correccion: "holm",
      controles: controlesVacios(),
      cobertura: { obras_elegibles: await q.obrasElegibles(), obras_auditadas: 0 },
      resultados: [],
      pagina: { limite: p.limite, total_resultados: 0, siguiente_cursor: null },
      resumen: texto("informe.resumen.inactiva"),
      limites,
      version_metodologia: VERSION_METODOLOGIA,
      generado_en: generadoEn,
    };
  }

  const corrida = await q.corrida(p.mes, p.modo);
  if (corrida === null) {
    throw new ErrorInforme(
      404,
      "informe_no_disponible",
      "No hay una corrida terminada para ese periodo y modo.",
    );
  }
  const totales = await q.totales(corrida);
  const filas = await q.pagina(corrida, p.limite, p.cursor);
  const hayMas = filas.length > p.limite;
  const pagina = hayMas ? filas.slice(0, p.limite) : filas;
  const resultados: Record<string, unknown>[] = [];
  for (let i = 0; i < pagina.length; i++) {
    const f = pagina[i];
    resultados.push({
      obra_id: f.obraId,
      titulo: f.titulo,
      modelo: f.modelo,
      prueba: f.prueba,
      nivel: f.nivel,
      p_crudo: f.pCrudo,
      p_ajustado: f.nivel === "no_evaluado" ? null : f.pAjustado,
      canario_detectado: f.k > 0,
      p_valor: f.pCrudo,
    });
  }
  const siguiente = hayMas && pagina.length > 0
    ? codificarCursor(p.creadorId, {
      obraId: pagina[pagina.length - 1].obraId,
      modeloId: pagina[pagina.length - 1].modeloId,
    })
    : null;

  const modelos = await q.modelosSondeados(corrida.id);
  const controles = await q.controles(corrida.id);
  let resumen: string;
  if (totales.obrasAuditadas === 0) {
    resumen = sustituir(texto("informe.resumen.sin_obras"), { periodo: corrida.periodo });
  } else if (totales.detecciones > 0) {
    resumen = sustituir(texto("informe.resumen.hallazgos"), {
      detecciones: String(totales.detecciones),
      periodo: corrida.periodo,
    });
  } else {
    resumen = sustituir(texto("informe.resumen.sin_hallazgos"), {
      modelos: String(modelos.length),
      obras: String(totales.obrasAuditadas),
      periodo: corrida.periodo,
    });
  }
  if (rotulo !== null) resumen = `${rotulo}: ${resumen}`;

  return {
    version_contrato: VERSION_CONTRATO,
    creador_id: p.creadorId,
    periodo: corrida.periodo,
    modo: corrida.modo,
    rotulo,
    auditoria_activa: true,
    idioma,
    estado_corrida: corrida.estado,
    modelos_sondeados: modelos,
    obras_auditadas: totales.obrasAuditadas,
    detecciones: totales.detecciones,
    umbral: corrida.alfa,
    alfa: corrida.alfa,
    correccion: "holm",
    controles: {
      negativos_total: controles.negativosTotal,
      negativos_con_deteccion: controles.negativosConDeteccion,
      positivos_total: controles.positivosTotal,
      positivos_detectados: controles.positivosDetectados,
      modelos_invalidos: controles.modelosInvalidos,
    },
    cobertura: { obras_elegibles: await q.obrasElegibles(), obras_auditadas: totales.obrasAuditadas },
    resultados,
    pagina: { limite: p.limite, total_resultados: totales.totalResultados, siguiente_cursor: siguiente },
    resumen,
    limites,
    version_metodologia: corrida.versionMetodologia,
    generado_en: generadoEn,
  };
}

function controlesVacios() {
  return {
    negativos_total: 0,
    negativos_con_deteccion: 0,
    positivos_total: 0,
    positivos_detectados: 0,
    modelos_invalidos: [],
  };
}
