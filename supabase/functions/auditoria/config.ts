// Validacion de la configuracion (design §4). No lee la base de datos.
// Los errores listan NOMBRES de variables, nunca valores.

export type EntornoEco = "desarrollo" | "pruebas" | "produccion";

export interface ConfigAuditoria {
  entorno: EntornoEco;
  permitirSimulado: boolean;
  alfa: number;
  presupuestoMaxUsd: number;
  pctMaxPorTitular: number;
  pctAlertaCosto: number;
  consentimientoPorDefecto: "opt_in" | "opt_out";
  prefijoReglas: string[];
  idiomaPorDefecto: string;
  obrasPorTitular: number;
  maxSondeosCorrida: number;
  minControles: number;
  maxPrefijoCaracteres: number;
  maxRespuestaCaracteres: number;
  maxTokens: number;
  retencionDias: number;
  /** Prueba difusa [EXTENSION]: sondeos `continuacion` en obras de AUDITORIA_PREFIJO_REGLAS. Por defecto false. */
  pruebaDifusa: boolean;
  /** N de continuaciones nulas de la prueba difusa (por defecto 99). */
  difusaNulos: number;
  loteMaxSondeos: number;
  loteMaxSegundos: number;
  reservaSegundos: number;
  timeoutMs: number;
  reintentosMax: number;
  urlPanel: string;
  /** Base publica de las Edge Functions (enlace de baja del correo). Por defecto SUPABASE_URL + /functions/v1. */
  urlFunciones: string;
  /** Secreto del HMAC del enlace de baja. Nunca se registra. */
  secretoBaja: string;
  informeLimitePorDefecto: number;
  informeLimiteMaximo: number;
  /** Llave de ingesta (x-eco-ingesta-key). Nunca se registra. */
  ingestaSecret: string;
  /** Cadena de conexion directa a Postgres (SUPABASE_DB_URL). Nunca se registra. */
  dbUrl: string;
  /** Modelo mock de corridas simuladas lanzadas por la API: probabilidad de reproducir el canario. */
  mockProbabilidad: number;
  mockSemilla: number;
}

export interface ResultadoConfig {
  /** Presente solo si no hay faltantes ni invalidas. */
  config: ConfigAuditoria | null;
  /** Nombres de variables obligatorias ausentes o vacias. */
  faltantes: string[];
  /** Nombres de variables presentes con un valor fuera de rango. */
  invalidas: string[];
}

export type Entorno = Record<string, string | undefined>;

/** Variables obligatorias sin defecto (design §4). */
export const VARIABLES_OBLIGATORIAS = [
  "ECO_ENTORNO",
  "INGESTA_SECRET",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_DB_URL",
  "AUDITORIA_ALFA",
  "AUDITORIA_PRESUPUESTO_MAX_USD",
  "AUDITORIA_CONSENTIMIENTO_POR_DEFECTO",
  "ECO_IDIOMA_POR_DEFECTO",
  "AUDITORIA_SECRETO_BAJA",
  "ECO_URL_PANEL",
];

const REGLAS_ADMITIDAS = ["libre", "de_pago"];
const PATRON_LLAVE = /^AUDITORIA_LLAVE_[A-Z0-9_]+$/;
const PATRON_IDIOMA = /^[a-z]{2}(-[A-Z]{2})?$/;

/** Lee las variables desde Deno.env, sin devolver nada que no sea del modulo. */
export function leerEntornoDeDeno(): Entorno {
  const salida: Entorno = {};
  const nombres = VARIABLES_OBLIGATORIAS.concat(nombresOpcionales());
  for (let i = 0; i < nombres.length; i++) {
    salida[nombres[i]] = Deno.env.get(nombres[i]);
  }
  return salida;
}

function nombresOpcionales(): string[] {
  return [
    "ECO_PERMITIR_SIMULADO",
    "ECO_URL_FUNCIONES",
    "AUDITORIA_PCT_MAX_POR_TITULAR",
    "AUDITORIA_PCT_ALERTA_COSTO",
    "AUDITORIA_PREFIJO_REGLAS",
    "AUDITORIA_OBRAS_POR_TITULAR",
    "AUDITORIA_MAX_SONDEOS_CORRIDA",
    "AUDITORIA_MIN_CONTROLES",
    "AUDITORIA_MAX_PREFIJO_CARACTERES",
    "AUDITORIA_MAX_RESPUESTA_CARACTERES",
    "AUDITORIA_MAX_TOKENS",
    "AUDITORIA_RETENCION_DIAS",
    "AUDITORIA_PRUEBA_DIFUSA",
    "AUDITORIA_DIFUSA_NULOS",
    "AUDITORIA_LOTE_MAX_SONDEOS",
    "AUDITORIA_LOTE_MAX_SEGUNDOS",
    "AUDITORIA_RESERVA_SEGUNDOS",
    "AUDITORIA_TIMEOUT_MS",
    "AUDITORIA_REINTENTOS_MAX",
    "INFORME_LIMITE_POR_DEFECTO",
    "INFORME_LIMITE_MAXIMO",
    "AUDITORIA_MOCK_PROBABILIDAD",
    "AUDITORIA_MOCK_SEMILLA",
  ];
}

function vacio(valor: string | undefined): boolean {
  return valor === undefined || valor.trim() === "";
}

class Lector {
  env: Entorno;
  faltantes: string[] = [];
  invalidas: string[] = [];

  constructor(env: Entorno) {
    this.env = env;
  }

  obligatoria(nombre: string): string {
    const valor = this.env[nombre];
    if (vacio(valor)) {
      this.faltantes.push(nombre);
      return "";
    }
    return (valor as string).trim();
  }

  numero(
    nombre: string,
    defecto: number | null,
    minimo: number,
    maximo: number,
    entero: boolean,
    minimoExclusivo = false,
    maximoExclusivo = false,
  ): number {
    const crudo = this.env[nombre];
    if (vacio(crudo)) {
      if (defecto === null) {
        this.faltantes.push(nombre);
        return NaN;
      }
      return defecto;
    }
    const texto = (crudo as string).trim();
    const valor = Number(texto);
    const valido = /^[0-9]+(\.[0-9]+)?$/.test(texto) && Number.isFinite(valor) &&
      (!entero || Number.isInteger(valor)) &&
      (minimoExclusivo ? valor > minimo : valor >= minimo) &&
      (maximoExclusivo ? valor < maximo : valor <= maximo);
    if (!valido) {
      this.invalidas.push(nombre);
      return NaN;
    }
    return valor;
  }

  booleano(nombre: string, defecto: boolean): boolean {
    const crudo = this.env[nombre];
    if (vacio(crudo)) {
      return defecto;
    }
    const texto = (crudo as string).trim().toLowerCase();
    if (texto === "true") return true;
    if (texto === "false") return false;
    this.invalidas.push(nombre);
    return defecto;
  }
}

/** Valida el entorno. Si hay problemas, `config` es null y se devuelven solo nombres. */
export function validarConfig(env: Entorno): ResultadoConfig {
  const l = new Lector(env);

  let entorno: EntornoEco = "desarrollo";
  const entornoCrudo = l.obligatoria("ECO_ENTORNO");
  if (entornoCrudo === "desarrollo" || entornoCrudo === "pruebas" || entornoCrudo === "produccion") {
    entorno = entornoCrudo;
  } else if (entornoCrudo !== "") {
    l.invalidas.push("ECO_ENTORNO");
  }

  const ingestaSecret = l.obligatoria("INGESTA_SECRET");
  const dbUrl = l.obligatoria("SUPABASE_DB_URL");
  if (dbUrl !== "" && !/^postgres(ql)?:\/\/\S+$/.test(dbUrl)) {
    l.invalidas.push("SUPABASE_DB_URL");
  }
  const supabaseUrl = l.obligatoria("SUPABASE_URL");
  l.obligatoria("SUPABASE_SERVICE_ROLE_KEY");
  const secretoBaja = l.obligatoria("AUDITORIA_SECRETO_BAJA");
  const urlPanel = l.obligatoria("ECO_URL_PANEL");
  if (urlPanel !== "" && !/^https?:\/\/[^\s]+$/.test(urlPanel)) {
    l.invalidas.push("ECO_URL_PANEL");
  }

  let urlFunciones = vacio(env["ECO_URL_FUNCIONES"])
    ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1`
    : (env["ECO_URL_FUNCIONES"] as string).trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(urlFunciones)) {
    if (!vacio(env["ECO_URL_FUNCIONES"])) l.invalidas.push("ECO_URL_FUNCIONES");
    urlFunciones = "";
  }

  const alfa = l.numero("AUDITORIA_ALFA", null, 0, 0.5, false, true, true);
  const presupuestoMaxUsd = l.numero("AUDITORIA_PRESUPUESTO_MAX_USD", null, 0, 1e9, false, true);

  let consentimiento: "opt_in" | "opt_out" = "opt_in";
  const consentimientoCrudo = l.obligatoria("AUDITORIA_CONSENTIMIENTO_POR_DEFECTO");
  if (consentimientoCrudo === "opt_in" || consentimientoCrudo === "opt_out") {
    consentimiento = consentimientoCrudo;
  } else if (consentimientoCrudo !== "") {
    l.invalidas.push("AUDITORIA_CONSENTIMIENTO_POR_DEFECTO");
  }

  const idioma = l.obligatoria("ECO_IDIOMA_POR_DEFECTO");
  if (idioma !== "" && !PATRON_IDIOMA.test(idioma)) {
    l.invalidas.push("ECO_IDIOMA_POR_DEFECTO");
  }

  const prefijoReglas: string[] = [];
  const reglasCrudo = vacio(env["AUDITORIA_PREFIJO_REGLAS"])
    ? "libre"
    : (env["AUDITORIA_PREFIJO_REGLAS"] as string);
  const partes = reglasCrudo.split(",");
  for (let i = 0; i < partes.length; i++) {
    const regla = partes[i].trim();
    if (regla === "") {
      continue;
    }
    if (REGLAS_ADMITIDAS.indexOf(regla) < 0) {
      l.invalidas.push("AUDITORIA_PREFIJO_REGLAS");
      break;
    }
    if (prefijoReglas.indexOf(regla) < 0) {
      prefijoReglas.push(regla);
    }
  }

  const config: ConfigAuditoria = {
    entorno,
    permitirSimulado: l.booleano("ECO_PERMITIR_SIMULADO", false),
    alfa,
    presupuestoMaxUsd,
    pctMaxPorTitular: l.numero("AUDITORIA_PCT_MAX_POR_TITULAR", 20, 0, 100, false, true),
    pctAlertaCosto: l.numero("AUDITORIA_PCT_ALERTA_COSTO", 80, 0, 100, false, true),
    consentimientoPorDefecto: consentimiento,
    prefijoReglas,
    idiomaPorDefecto: idioma,
    obrasPorTitular: l.numero("AUDITORIA_OBRAS_POR_TITULAR", 3, 1, 1000, true),
    maxSondeosCorrida: l.numero("AUDITORIA_MAX_SONDEOS_CORRIDA", 5000, 1, 10_000_000, true),
    minControles: l.numero("AUDITORIA_MIN_CONTROLES", 5, 1, 10_000, true),
    maxPrefijoCaracteres: l.numero("AUDITORIA_MAX_PREFIJO_CARACTERES", 400, 1, 100_000, true),
    maxRespuestaCaracteres: l.numero("AUDITORIA_MAX_RESPUESTA_CARACTERES", 2000, 16, 1_000_000, true),
    maxTokens: l.numero("AUDITORIA_MAX_TOKENS", 200, 1, 100_000, true),
    retencionDias: l.numero("AUDITORIA_RETENCION_DIAS", 90, 1, 36_500, true),
    pruebaDifusa: l.booleano("AUDITORIA_PRUEBA_DIFUSA", false),
    difusaNulos: l.numero("AUDITORIA_DIFUSA_NULOS", 99, 1, 9999, true),
    loteMaxSondeos: l.numero("AUDITORIA_LOTE_MAX_SONDEOS", 20, 1, 10_000, true),
    loteMaxSegundos: l.numero("AUDITORIA_LOTE_MAX_SEGUNDOS", 45, 1, 3600, true),
    reservaSegundos: l.numero("AUDITORIA_RESERVA_SEGUNDOS", 120, 1, 86_400, true),
    timeoutMs: l.numero("AUDITORIA_TIMEOUT_MS", 30_000, 100, 600_000, true),
    reintentosMax: l.numero("AUDITORIA_REINTENTOS_MAX", 3, 0, 20, true),
    urlPanel,
    urlFunciones,
    secretoBaja,
    informeLimitePorDefecto: l.numero("INFORME_LIMITE_POR_DEFECTO", 50, 1, 10_000, true),
    informeLimiteMaximo: l.numero("INFORME_LIMITE_MAXIMO", 200, 1, 10_000, true),
    ingestaSecret,
    dbUrl,
    mockProbabilidad: l.numero("AUDITORIA_MOCK_PROBABILIDAD", 0, 0, 1, false),
    mockSemilla: l.numero("AUDITORIA_MOCK_SEMILLA", 1, 0, 2_147_483_647, true),
  };

  if (
    l.invalidas.indexOf("INFORME_LIMITE_POR_DEFECTO") < 0 &&
    l.invalidas.indexOf("INFORME_LIMITE_MAXIMO") < 0 &&
    config.informeLimitePorDefecto > config.informeLimiteMaximo
  ) {
    l.invalidas.push("INFORME_LIMITE_POR_DEFECTO");
  }
  if (
    l.invalidas.indexOf("AUDITORIA_RESERVA_SEGUNDOS") < 0 &&
    l.invalidas.indexOf("AUDITORIA_LOTE_MAX_SEGUNDOS") < 0 &&
    config.reservaSegundos <= config.loteMaxSegundos
  ) {
    l.invalidas.push("AUDITORIA_RESERVA_SEGUNDOS");
  }

  if (l.faltantes.length > 0 || l.invalidas.length > 0) {
    return { config: null, faltantes: l.faltantes, invalidas: l.invalidas };
  }
  return { config, faltantes: [], invalidas: [] };
}

/** Nombres de llaves de modelos activos que no estan definidas o tienen un nombre invalido. */
export function llavesFaltantes(
  modelosActivos: { variable_llave: string | null }[],
  env: Entorno,
): { faltantes: string[]; invalidas: string[] } {
  const faltantes: string[] = [];
  const invalidas: string[] = [];
  for (let i = 0; i < modelosActivos.length; i++) {
    const nombre = modelosActivos[i].variable_llave;
    if (nombre === null || !PATRON_LLAVE.test(nombre)) {
      invalidas.push(nombre === null ? "(sin_variable_llave)" : "variable_llave_invalida");
      continue;
    }
    if (vacio(env[nombre]) && faltantes.indexOf(nombre) < 0) {
      faltantes.push(nombre);
    }
  }
  return { faltantes, invalidas };
}
