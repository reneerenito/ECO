// Correo mensual (design §10, §12; R9). El workflow de n8n solo envia: aqui se decide a quien, con que texto y
// que pasa si falla. `prepararLote` crea las filas de `auditoria_envios` (una por titular, periodo y modo),
// reserva un lote y devuelve el correo ya redactado; `registrarResultado` cierra cada envio; el enlace de baja
// lleva un token HMAC con vencimiento. Nada de lo que se arma lleva secretos ni textos de obras.
import { igualesSeguro } from "../_shared/http.ts";
import { consultasInforme } from "../informe/consultas.ts";
import { construirInforme } from "../informe/manejador.ts";
import type { Ejecutor } from "./bd.ts";
import type { ConfigAuditoria } from "./config.ts";
import { ErrorCorrida } from "./corridas.ts";

export const DIAS_VENCE_TOKEN_BAJA = 60;
export const INTENTOS_MAX_ENVIO = 4;
export const ESPERA_BASE_SEGUNDOS = 15 * 60;
export const ESPERA_MAX_SEGUNDOS = 6 * 3600;
export const RESERVA_ENVIO_SEGUNDOS = 600;
export const LOTE_ENVIOS_POR_DEFECTO = 20;
export const LOTE_ENVIOS_MAXIMO = 100;

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
const PATRON_CORREO = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const CLAVES_CORREO = ["correo.asunto", "correo.cuerpo", "correo.baja"];

// ---------------------------------------------------------------- token de baja

async function firmar(texto: string, secreto: string): Promise<string> {
  const llave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const firma = new Uint8Array(await crypto.subtle.sign("HMAC", llave, new TextEncoder().encode(texto)));
  let hex = "";
  for (let i = 0; i < firma.length; i++) hex += firma[i].toString(16).padStart(2, "0");
  return hex;
}

/** Token `creador.vence.firma`: HMAC-SHA256 de `creador.vence` (vence en segundos Unix). Sin datos personales. */
export async function crearTokenBaja(
  creadorId: string,
  secreto: string,
  ahoraSegundos: number,
): Promise<string> {
  const vence = Math.floor(ahoraSegundos) + DIAS_VENCE_TOKEN_BAJA * 86400;
  const base = `${creadorId.toLowerCase()}.${vence}`;
  return `${base}.${await firmar(base, secreto)}`;
}

/** Devuelve el id del titular si el token es valido y no ha vencido; si no, null. Comparacion en tiempo constante. */
export async function verificarTokenBaja(
  token: string,
  secreto: string,
  ahoraSegundos: number,
): Promise<string | null> {
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  const [creadorId, vence, firma] = partes;
  if (!PATRON_UUID.test(creadorId) || !/^\d{1,12}$/.test(vence) || !/^[0-9a-f]{64}$/.test(firma)) return null;
  const esperada = await firmar(`${creadorId}.${vence}`, secreto);
  if (!igualesSeguro(firma, esperada)) return null;
  if (Number(vence) < ahoraSegundos) return null;
  return creadorId.toLowerCase();
}

// ---------------------------------------------------------------- redaccion

function sustituir(texto: string, valores: Record<string, string>): string {
  return texto.replace(/\{([a-z_]+)\}/g, (_c, nombre: string) => valores[nombre] ?? `{${nombre}}`);
}

export function recortarError(texto: string): string {
  return texto.replace(PATRON_CORREO, "[correo]").slice(0, 200);
}

export interface CorreoRedactado {
  asunto: string;
  cuerpo: string;
}

async function plantillasCorreo(
  sql: Ejecutor,
  idioma: string,
  porDefecto: string,
): Promise<Map<string, string>> {
  const q = consultasInforme(sql, "00000000-0000-0000-0000-000000000000");
  let textos = await q.plantillas(idioma, CLAVES_CORREO);
  if (textos.size < CLAVES_CORREO.length) textos = await q.plantillas(porDefecto, CLAVES_CORREO);
  return textos;
}

const ORDEN_NIVEL = ["evidencia", "indicio", "invalido", "no_evaluado", "sin_hallazgos"];

async function nivelGeneral(sql: Ejecutor, corridaId: string, creadorId: string | null): Promise<string> {
  const filas = creadorId === null
    ? await sql`select distinct nivel from auditoria_resultados where corrida_id = ${corridaId}::uuid`
    : await sql`
        select distinct nivel from auditoria_resultados
         where corrida_id = ${corridaId}::uuid and creador_id = ${creadorId}::uuid`;
  const presentes = new Set<string>();
  for (let i = 0; i < filas.length; i++) presentes.add(filas[i].nivel as string);
  for (let i = 0; i < ORDEN_NIVEL.length; i++) if (presentes.has(ORDEN_NIVEL[i])) return ORDEN_NIVEL[i];
  return "no_evaluado";
}

function armarCorreo(
  textos: Map<string, string>,
  v: {
    periodo: string;
    modo: string;
    nivel: string;
    resumen: string;
    limites: string[];
    enlacePanel: string;
    enlaceBaja: string | null;
    rotulo: string | null;
  },
): CorreoRedactado {
  let lista = "";
  for (let i = 0; i < v.limites.length; i++) lista += (i > 0 ? "\n" : "") + `- ${v.limites[i]}`;
  const baja = v.enlaceBaja === null
    ? ""
    : sustituir(textos.get("correo.baja") ?? "", { enlace_baja: v.enlaceBaja });
  const cuerpo = sustituir(textos.get("correo.cuerpo") ?? "", {
    resumen: v.resumen,
    modo: v.modo,
    nivel: v.nivel,
    limites: lista,
    enlace_panel: v.enlacePanel,
    baja,
  });
  let asunto = sustituir(textos.get("correo.asunto") ?? "", { periodo: v.periodo });
  if (v.rotulo !== null) asunto = `${v.rotulo} · ${asunto}`;
  return { asunto, cuerpo: v.rotulo !== null ? `${v.rotulo}\n\n${cuerpo}` : cuerpo };
}

// ---------------------------------------------------------------- lote

export interface EnvioDelLote {
  id: string;
  para_operador: boolean;
  /** Correo del titular; null cuando va al operador (la direccion la pone el workflow). */
  destinatario: string | null;
  asunto: string;
  cuerpo: string;
}

export interface RespuestaLote {
  corrida: { id: string; periodo: string; modo: string } | null;
  motivo: string | null;
  envios: EnvioDelLote[];
  omitidos: number;
  pendientes: number;
}

export interface PeticionLote {
  periodo: string | null;
  modo: "real" | "simulado";
  max: number;
}

export function validarPeticionLote(cuerpo: Record<string, unknown>): PeticionLote {
  const modo = cuerpo.modo === undefined || cuerpo.modo === null ? "real" : String(cuerpo.modo);
  if (modo !== "real" && modo !== "simulado") {
    throw new ErrorCorrida(400, "parametro_invalido", "modo debe ser real o simulado.");
  }
  let periodo: string | null = null;
  if (cuerpo.periodo !== undefined && cuerpo.periodo !== null) {
    periodo = String(cuerpo.periodo);
    if (!PATRON_PERIODO.test(periodo)) {
      throw new ErrorCorrida(400, "parametro_invalido", "periodo debe ser AAAA-MM.");
    }
  }
  let max = LOTE_ENVIOS_POR_DEFECTO;
  if (cuerpo.max !== undefined && cuerpo.max !== null) {
    const n = Number(cuerpo.max);
    if (!Number.isInteger(n) || n < 1 || n > LOTE_ENVIOS_MAXIMO) {
      throw new ErrorCorrida(
        400,
        "parametro_invalido",
        `max debe ser un entero entre 1 y ${LOTE_ENVIOS_MAXIMO}.`,
      );
    }
    max = n;
  }
  return { periodo, modo, max };
}

export async function prepararLote(
  sql: Ejecutor,
  config: ConfigAuditoria,
  p: PeticionLote,
  reloj?: () => Date,
): Promise<RespuestaLote> {
  if (p.modo === "simulado" && config.entorno === "produccion" && !config.permitirSimulado) {
    throw new ErrorCorrida(400, "modo_no_permitido", "El modo simulado esta deshabilitado en produccion.");
  }
  // sin reloj inyectado manda el reloj de la base: el de la funcion puede ir unos milisegundos atrasado
  // respecto del `now()` con que se creo la fila, y entonces la fila recien creada no se reservaria
  const ahora = reloj ?? (() => new Date());
  const instante = reloj === undefined ? null : reloj().toISOString();
  const corridas = p.periodo === null
    ? await sql`
        select id, periodo, modo from auditoria_corridas
         where modo = ${p.modo} and fase = 'terminada' and estado in ('completada', 'parcial', 'abortada_presupuesto')
         order by periodo desc limit 1`
    : await sql`
        select id, periodo, modo from auditoria_corridas
         where modo = ${p.modo} and periodo = ${p.periodo} and fase = 'terminada'
           and estado in ('completada', 'parcial', 'abortada_presupuesto')`;
  if (corridas.length === 0) {
    return { corrida: null, motivo: "sin_corrida_terminada", envios: [], omitidos: 0, pendientes: 0 };
  }
  const corrida = { id: corridas[0].id as string, periodo: corridas[0].periodo as string, modo: p.modo };

  // 1. una fila por destinatario (idempotente por la unicidad creador_id, periodo, modo)
  if (p.modo === "simulado") {
    await sql`
      insert into auditoria_envios (creador_id, corrida_id, periodo, modo)
      values (null, ${corrida.id}::uuid, ${corrida.periodo}, 'simulado')
      on conflict (creador_id, periodo, modo) do nothing`;
  } else {
    await sql`
      insert into auditoria_envios (creador_id, corrida_id, periodo, modo)
      select c.id, ${corrida.id}::uuid, ${corrida.periodo}, 'real'
        from creadores c
       where c.email is not null and c.email <> ''
         and auditoria_consentimiento(c.id, ${config.consentimientoPorDefecto})
         and coalesce((select pr.correo_activo from auditoria_preferencias pr where pr.creador_id = c.id), true)
         and exists (select 1 from auditoria_resultados r
                      where r.corrida_id = ${corrida.id}::uuid and r.creador_id = c.id and r.visible_titular)
      on conflict (creador_id, periodo, modo) do nothing`;
  }

  // 2. reservar un lote: pendientes que ya toca intentar y reservas vencidas (el workflow murio a mitad)
  const reservados = await sql`
    update auditoria_envios e
       set estado = 'reservado', reservado_hasta = coalesce(${instante}::timestamptz, now()) + make_interval(secs => ${RESERVA_ENVIO_SEGUNDOS})
     where e.id in (
       select id from auditoria_envios
        where corrida_id = ${corrida.id}::uuid and modo = ${p.modo}
          and ((estado = 'pendiente' and siguiente_intento_en <= coalesce(${instante}::timestamptz, now()))
            or (estado = 'reservado' and reservado_hasta < coalesce(${instante}::timestamptz, now())))
        order by siguiente_intento_en, id
        limit ${p.max}
        for update skip locked)
    returning e.id, e.creador_id`;

  // 3. redactar cada correo
  const envios: EnvioDelLote[] = [];
  let omitidos = 0;
  const ordenados = [...reservados].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (let i = 0; i < ordenados.length; i++) {
    const envioId = ordenados[i].id as string;
    const creadorId = (ordenados[i].creador_id as string | null) ?? null;
    if (creadorId === null) {
      envios.push(await correoDeOperador(sql, config, envioId, corrida));
      continue;
    }
    const redactado = await correoDeTitular(sql, config, envioId, creadorId, corrida, ahora);
    if (redactado === null) {
      omitidos++;
      await sql`
        update auditoria_envios set estado = 'omitido', reservado_hasta = null where id = ${envioId}::uuid`;
    } else {
      envios.push(redactado);
    }
  }

  const [n] = await sql`
    select count(*)::int as n from auditoria_envios
     where corrida_id = ${corrida.id}::uuid and modo = ${p.modo} and estado in ('pendiente', 'reservado')`;
  return { corrida, motivo: null, envios, omitidos, pendientes: Number(n.n) - envios.length };
}

async function correoDeOperador(
  sql: Ejecutor,
  config: ConfigAuditoria,
  envioId: string,
  corrida: { id: string; periodo: string; modo: string },
): Promise<EnvioDelLote> {
  const [t] = await sql`
    select count(distinct creador_id)::int as titulares, count(distinct obra_id)::int as obras
      from auditoria_resultados where corrida_id = ${corrida.id}::uuid`;
  const textos = await plantillasCorreo(sql, config.idiomaPorDefecto, config.idiomaPorDefecto);
  const q = consultasInforme(sql, "00000000-0000-0000-0000-000000000000");
  const rotuloTextos = await q.plantillas(config.idiomaPorDefecto, ["informe.rotulo.simulacion"]);
  const rotulo = rotuloTextos.get("informe.rotulo.simulacion") ?? "SIMULACION";
  const limites: string[] = [];
  const lt = await q.plantillas(config.idiomaPorDefecto, [1, 2, 3, 4, 5, 6, 7].map((i) => `limite.${i}`));
  for (let i = 1; i <= 7; i++) limites.push(lt.get(`limite.${i}`) ?? "");
  const nivel = await nivelGeneral(sql, corrida.id, null);
  const c = armarCorreo(textos, {
    periodo: corrida.periodo,
    modo: corrida.modo,
    nivel,
    resumen:
      `Corrida simulada ${corrida.periodo}: ${t.titulares} titulares y ${t.obras} obras. Este correo solo va al operador; ningun titular lo recibe.`,
    limites,
    enlacePanel: config.urlPanel,
    enlaceBaja: null,
    rotulo,
  });
  return { id: envioId, para_operador: true, destinatario: null, ...c };
}

async function correoDeTitular(
  sql: Ejecutor,
  config: ConfigAuditoria,
  envioId: string,
  creadorId: string,
  corrida: { id: string; periodo: string; modo: string },
  ahora: () => Date,
): Promise<EnvioDelLote | null> {
  // se revisa otra vez al reservar: pudo darse de baja o retirar el consentimiento despues de crear la fila
  const [e] = await sql`
    select c.email,
           auditoria_consentimiento(c.id, ${config.consentimientoPorDefecto}) as activa,
           coalesce((select pr.correo_activo from auditoria_preferencias pr where pr.creador_id = c.id), true) as correo
      from creadores c where c.id = ${creadorId}::uuid`;
  if (!e || e.email === null || e.email === "" || e.activa !== true || e.correo !== true) return null;

  const informe = await construirInforme(
    {
      resultadoConfig: { config, faltantes: [], invalidas: [] },
      sql,
      verificarJwt: () => Promise.resolve(null),
      ahora,
    },
    consultasInforme(sql, creadorId),
    { creadorId, mes: corrida.periodo, modo: "real", idiomaPedido: null, limite: 1, cursor: null },
  );
  const idioma = String(informe.idioma);
  const textos = await plantillasCorreo(sql, idioma, config.idiomaPorDefecto);
  const token = await crearTokenBaja(creadorId, config.secretoBaja, ahora().getTime() / 1000);
  const enlaceBaja = `${config.urlFunciones}/auditoria/baja?t=${token}`;
  const nivel = await nivelGeneral(sql, corrida.id, creadorId);
  const c = armarCorreo(textos, {
    periodo: corrida.periodo,
    modo: String(informe.modo),
    nivel,
    resumen: String(informe.resumen),
    limites: informe.limites as string[],
    enlacePanel: config.urlPanel,
    enlaceBaja,
    rotulo: null,
  });
  return { id: envioId, para_operador: false, destinatario: e.email as string, ...c };
}

// ---------------------------------------------------------------- resultado de un envio

export interface ResultadoEnvio {
  id: string;
  estado: string;
  intentos: number;
  siguiente_intento_en: string | null;
}

export function esperaSegundos(intentos: number): number {
  const espera = ESPERA_BASE_SEGUNDOS * Math.pow(2, Math.max(0, intentos - 1));
  return Math.min(espera, ESPERA_MAX_SEGUNDOS);
}

/** Cierra un envio: `enviado`, o una nueva espera, o `fallido` al agotar los intentos. Repetir no cambia nada. */
export async function registrarResultado(
  sql: Ejecutor,
  id: string,
  ok: boolean,
  errorTexto: string | null,
): Promise<ResultadoEnvio> {
  const filas = await sql.begin(async (tx) => {
    const t = tx as unknown as Ejecutor;
    const [e] = await t`
      select estado, intentos from auditoria_envios where id = ${id}::uuid for update`;
    if (!e) throw new ErrorCorrida(404, "envio_no_encontrado", "El envio no existe.");
    if (e.estado !== "reservado" && e.estado !== "pendiente") {
      return await t`
        select id, estado, intentos, siguiente_intento_en from auditoria_envios where id = ${id}::uuid`;
    }
    const intentos = Number(e.intentos) + 1;
    if (ok) {
      return await t`
        update auditoria_envios
           set estado = 'enviado', intentos = ${intentos}, enviado_en = now(), error = null, reservado_hasta = null
         where id = ${id}::uuid
        returning id, estado, intentos, siguiente_intento_en`;
    }
    const mensaje = recortarError(errorTexto ?? "error_desconocido");
    if (intentos >= INTENTOS_MAX_ENVIO) {
      return await t`
        update auditoria_envios
           set estado = 'fallido', intentos = ${intentos}, error = ${mensaje}, reservado_hasta = null
         where id = ${id}::uuid
        returning id, estado, intentos, siguiente_intento_en`;
    }
    return await t`
      update auditoria_envios
         set estado = 'pendiente', intentos = ${intentos}, error = ${mensaje}, reservado_hasta = null,
             siguiente_intento_en = now() + make_interval(secs => ${esperaSegundos(intentos)})
       where id = ${id}::uuid
      returning id, estado, intentos, siguiente_intento_en`;
  });
  const f = filas[0];
  return {
    id: f.id as string,
    estado: f.estado as string,
    intentos: Number(f.intentos),
    siguiente_intento_en: f.estado === "pendiente"
      ? new Date(f.siguiente_intento_en as string).toISOString()
      : null,
  };
}

// ---------------------------------------------------------------- baja

/** `correo_activo = false`, sin tocar el consentimiento de auditoria, y cancela los envios que no salieron. */
export async function darDeBajaDelCorreo(
  sql: Ejecutor,
  config: ConfigAuditoria,
  creadorId: string,
): Promise<void> {
  const [c] = await sql`select id from creadores where id = ${creadorId}::uuid`;
  if (!c) throw new ErrorCorrida(404, "creador_no_encontrado", "El titular no existe.");
  await sql`
    insert into auditoria_preferencias (creador_id, auditoria_activa, correo_activo)
    values (${creadorId}::uuid, auditoria_consentimiento(${creadorId}::uuid, ${config.consentimientoPorDefecto}), false)
    on conflict (creador_id) do update set correo_activo = false`;
  await sql`
    update auditoria_envios set estado = 'omitido', reservado_hasta = null
     where creador_id = ${creadorId}::uuid and estado in ('pendiente', 'reservado')`;
}
