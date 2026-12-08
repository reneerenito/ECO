// Servicio de corridas (design §10; R13.1–13.2). Funciones de acceso a la base de datos para crear y
// consultar corridas y para armar la configuracion del mock. Nada de lo que devuelve incluye secretos,
// prompts ni respuestas.
import type { Ejecutor } from "./bd.ts";
import { cargarCatalogo } from "./bd.ts";
import type { ConfigAuditoria } from "./config.ts";
import { crearCliente, type FilaModelo, type OpcionesFabrica } from "./clientes/fabrica.ts";
import { ErrorConfiguracion } from "./clientes/tipos.ts";
import type { ConfigMock } from "./clientes/mock.ts";
import { VERSION_METODOLOGIA } from "./estadistica.ts";
import { hashPrompt } from "./prompts.ts";
import { formatearSecreto } from "./canarios.ts";
import type { ModoCorrida } from "./seleccion.ts";

export class ErrorCorrida extends Error {
  codigo: string;
  status: number;
  constructor(status: number, codigo: string, mensaje?: string) {
    super(mensaje ?? codigo);
    this.name = "ErrorCorrida";
    this.codigo = codigo;
    this.status = status;
  }
}

export const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
const ADAPTADORES_REALES = ["openai_compatible", "anthropic", "gemini"];

export interface DetalleCorrida {
  id: string;
  periodo: string;
  modo: ModoCorrida;
  rotulo: string | null;
  estado: string;
  fase: string;
  terminada: boolean;
  alfa: number;
  semilla: number;
  version_metodologia: string;
  presupuesto_max_usd: number;
  costo_usd: number;
  costo_incierto_usd: number;
  sondeos: Record<string, number>;
  sondeos_planeados: number | null;
  pruebas_planeadas: number | null;
  alertas: number;
  creada_en: string;
  terminada_en: string | null;
}

interface FilaModeloActivo extends FilaModelo {
  id: string;
  precio_entrada: string;
  precio_salida: string;
}

async function modelosActivos(ejecutor: Ejecutor): Promise<FilaModeloActivo[]> {
  const filas = await ejecutor`
    select id, proveedor, adaptador, id_modelo, url_base, variable_llave, precio_entrada, precio_salida
      from auditoria_modelos where activo order by id`;
  const salida: FilaModeloActivo[] = [];
  for (const f of filas) {
    salida.push({
      id: f.id as string,
      proveedor: f.proveedor as string,
      adaptador: f.adaptador as FilaModelo["adaptador"],
      id_modelo: f.id_modelo as string,
      url_base: (f.url_base as string | null) ?? null,
      variable_llave: (f.variable_llave as string | null) ?? null,
      precio_entrada: String(f.precio_entrada),
      precio_salida: String(f.precio_salida),
    });
  }
  return salida;
}

/**
 * Comprueba que hay modelos utilizables para el modo y que la fabrica puede construirlos. Una corrida
 * `real` con solo el mock activo falla con el error de la fabrica (`mock_no_permitido_en_real`).
 */
export async function validarModelosParaModo(
  ejecutor: Ejecutor,
  modo: ModoCorrida,
  config: ConfigAuditoria,
  opciones: OpcionesFabrica,
): Promise<FilaModeloActivo[]> {
  const activos = await modelosActivos(ejecutor);
  if (activos.length === 0) throw new ErrorCorrida(400, "sin_modelos_activos", "No hay modelos activos.");
  const opcionesConEntorno: OpcionesFabrica = { ...opciones, entorno: config.entorno };
  const usables: FilaModeloActivo[] = [];
  for (let i = 0; i < activos.length; i++) {
    const a = activos[i].adaptador;
    const sirve = modo === "real"
      ? ADAPTADORES_REALES.indexOf(a) >= 0 || (a === "prueba" && config.entorno === "pruebas")
      : a === "mock" || (a === "prueba" && config.entorno === "pruebas");
    if (sirve) usables.push(activos[i]);
  }
  if (usables.length === 0) {
    // sin modelos utiles: se deja que la fabrica explique por que el primero no sirve
    try {
      crearCliente(activos[0], { modo }, {
        ...opcionesConEntorno,
        configMock: opcionesConEntorno.configMock ?? { probabilidad: 0, semilla: 0, memoria: {} },
      });
    } catch (error) {
      if (error instanceof ErrorConfiguracion) throw new ErrorCorrida(400, error.codigo, error.message);
      throw error;
    }
    throw new ErrorCorrida(400, "sin_modelos_utilizables", "Ningun modelo activo sirve para este modo.");
  }
  for (let i = 0; i < usables.length; i++) {
    try {
      crearCliente(usables[i], { modo }, {
        ...opcionesConEntorno,
        configMock: opcionesConEntorno.configMock ?? { probabilidad: 0, semilla: 0, memoria: {} },
      });
    } catch (error) {
      if (error instanceof ErrorConfiguracion) throw new ErrorCorrida(400, error.codigo, error.message);
      throw error;
    }
  }
  return usables;
}

/** Huella de todo lo que fija el resultado: alfa, metodologia, limites, plantillas y modelos activos. */
export async function hashConfiguracion(
  ejecutor: Ejecutor,
  config: ConfigAuditoria,
  modelos: FilaModeloActivo[],
): Promise<string> {
  const catalogo = await cargarCatalogo(ejecutor);
  const idiomas =
    await ejecutor`select distinct idioma from auditoria_plantillas where activa order by idioma`;
  const versiones: string[] = [];
  for (const i of idiomas) {
    const v = catalogo.versionesUsadas(i.idioma as string);
    for (let k = 0; k < v.length; k++) versiones.push(v[k]);
  }
  const modelosTexto: string[] = [];
  for (let i = 0; i < modelos.length; i++) {
    const m = modelos[i];
    modelosTexto.push(`${m.id}|${m.proveedor}|${m.id_modelo}|${m.precio_entrada}|${m.precio_salida}`);
  }
  const huella = {
    metodologia: VERSION_METODOLOGIA,
    alfa: config.alfa,
    obrasPorTitular: config.obrasPorTitular,
    minControles: config.minControles,
    maxSondeosCorrida: config.maxSondeosCorrida,
    maxPrefijoCaracteres: config.maxPrefijoCaracteres,
    maxRespuestaCaracteres: config.maxRespuestaCaracteres,
    maxTokens: config.maxTokens,
    prefijoReglas: config.prefijoReglas,
    pruebaDifusa: config.pruebaDifusa,
    difusaNulos: config.difusaNulos,
    consentimiento: config.consentimientoPorDefecto,
    idiomaPorDefecto: config.idiomaPorDefecto,
    plantillas: versiones,
    modelos: modelosTexto,
  };
  return await hashPrompt(JSON.stringify(huella));
}

/** Crea la corrida del (periodo, modo) o devuelve la existente. */
export async function crearOExistente(
  ejecutor: Ejecutor,
  config: ConfigAuditoria,
  entrada: { periodo: string; modo: ModoCorrida; semilla: number | null },
  opcionesFabrica: OpcionesFabrica,
): Promise<{ corrida: DetalleCorrida; creada: boolean }> {
  if (!PATRON_PERIODO.test(entrada.periodo)) {
    throw new ErrorCorrida(400, "parametro_invalido", "periodo debe ser AAAA-MM.");
  }
  if (entrada.modo !== "real" && entrada.modo !== "simulado") {
    throw new ErrorCorrida(400, "parametro_invalido", "modo debe ser real o simulado.");
  }
  if (
    entrada.semilla !== null &&
    (!Number.isInteger(entrada.semilla) || entrada.semilla < 0 || entrada.semilla > 2_147_483_647)
  ) {
    throw new ErrorCorrida(400, "parametro_invalido", "semilla debe ser un entero entre 0 y 2147483647.");
  }
  if (entrada.modo === "simulado" && config.entorno === "produccion" && !config.permitirSimulado) {
    throw new ErrorCorrida(400, "modo_no_permitido", "El modo simulado esta deshabilitado en produccion.");
  }
  const existente = await ejecutor`
    select id from auditoria_corridas where periodo = ${entrada.periodo} and modo = ${entrada.modo}`;
  if (existente.length > 0) {
    return { corrida: await detalleCorrida(ejecutor, existente[0].id as string), creada: false };
  }
  const modelos = await validarModelosParaModo(ejecutor, entrada.modo, config, opcionesFabrica);
  const huella = await hashConfiguracion(ejecutor, config, modelos);
  const semilla = entrada.semilla ?? crypto.getRandomValues(new Uint32Array(1))[0] % 2_147_483_648;
  const filas = await ejecutor`
    insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                    presupuesto_max_usd, pct_max_por_titular)
    values (${entrada.periodo}, ${entrada.modo}, ${config.alfa}, ${semilla}, ${huella}, ${VERSION_METODOLOGIA},
            ${config.presupuestoMaxUsd}, ${config.pctMaxPorTitular})
    on conflict (periodo, modo) do nothing
    returning id`;
  if (filas.length > 0) {
    return { corrida: await detalleCorrida(ejecutor, filas[0].id as string), creada: true };
  }
  const [otra] = await ejecutor`
    select id from auditoria_corridas where periodo = ${entrada.periodo} and modo = ${entrada.modo}`;
  return { corrida: await detalleCorrida(ejecutor, otra.id as string), creada: false };
}

export async function detalleCorrida(ejecutor: Ejecutor, id: string): Promise<DetalleCorrida> {
  const filas = await ejecutor`select * from auditoria_corridas where id = ${id}::uuid`;
  if (filas.length === 0) throw new ErrorCorrida(404, "corrida_no_encontrada", "La corrida no existe.");
  const c = filas[0];
  const estados = await ejecutor`
    select estado, count(*)::int as n from auditoria_sondeos where corrida_id = ${id}::uuid group by estado`;
  const sondeos: Record<string, number> = {};
  for (const e of estados) sondeos[e.estado as string] = Number(e.n);
  const [alertas] = await ejecutor`
    select count(*)::int as n from auditoria_alertas where corrida_id = ${id}::uuid`;
  return {
    id: c.id as string,
    periodo: c.periodo as string,
    modo: c.modo as ModoCorrida,
    rotulo: c.modo === "simulado" ? "SIMULACION" : null,
    estado: c.estado as string,
    fase: c.fase as string,
    terminada: c.fase === "terminada",
    alfa: Number(c.alfa),
    semilla: Number(c.semilla),
    version_metodologia: c.version_metodologia as string,
    presupuesto_max_usd: Number(c.presupuesto_max_usd),
    costo_usd: Number(c.costo_usd),
    costo_incierto_usd: Number(c.costo_incierto_usd),
    sondeos,
    sondeos_planeados: c.sondeos_planeados === null ? null : Number(c.sondeos_planeados),
    pruebas_planeadas: c.pruebas_planeadas === null ? null : Number(c.pruebas_planeadas),
    alertas: Number(alertas.n),
    creada_en: (c.creada_en as Date).toISOString(),
    terminada_en: c.terminada_en === null ? null : (c.terminada_en as Date).toISOString(),
  };
}

/**
 * Configuracion del mock para una corrida simulada: "memoria" de cada canario de las obras sondeadas
 * (anclaje -> secreto). Con probabilidad p el mock completa el canario, como un modelo que lo memorizo.
 */
export async function configMockDeCorrida(
  ejecutor: Ejecutor,
  corridaId: string,
  probabilidad: number,
  semilla: number,
  contaminar: string | null = null,
): Promise<ConfigMock> {
  const filas = await ejecutor`
    select distinct c.texto_canario, c.secreto
      from auditoria_canarios c
     where c.tipo = 'real' and c.retirado_en is null
       and c.obra_id in (select obra_id from auditoria_sondeos
                          where corrida_id = ${corridaId}::uuid and obra_id is not null)`;
  const memoria: Record<string, string> = {};
  for (const f of filas) {
    const texto = f.texto_canario as string;
    const secreto = f.secreto as string;
    const formateado = formatearSecreto(secreto);
    const i = texto.lastIndexOf(formateado);
    if (i > 0) memoria[texto.slice(0, i).trimEnd()] = secreto;
  }
  return { probabilidad, semilla, memoria, contaminar };
}
