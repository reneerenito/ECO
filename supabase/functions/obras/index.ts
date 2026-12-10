// =====================================================================
// ECO · Edge Function "obras"  (dueña: Persona 1)
//
//   POST /obras            registra una obra: sube el original a Storage,
//                          calcula hash SHA-256 + sello de tiempo, fragmenta
//                          el texto y deja la obra "lista". Los embeddings se
//                          calculan DESPUÉS de responder, en segundo plano.
//   GET  /obras/feeds      (solo ingesta) creadores con feed RSS, para n8n.
//   POST /obras/reindexar  (solo ingesta) calcula embeddings pendientes.
//
// Por qué en segundo plano (reporte de P3, 2026-12-09): calcular embeddings
// consume mucha CPU y el runtime mata la función al pasar su límite. Antes eso
// dejaba la obra en "procesando" para siempre. Ahora la obra y sus fragmentos
// se guardan primero; si el cálculo se interrumpe, lo termina /obras/reindexar
// (pg_cron lo llama cada minuto mientras haya pendientes).
//
// Autenticación (una de dos):
//   * Authorization: Bearer <JWT del creador>   → panel de la Persona 3
//   * x-eco-ingesta-key: <INGESTA_SECRET>        → n8n y scripts; el cuerpo
//                                                  debe traer creador_id
// Contrato completo: docs/openapi.yaml
// =====================================================================

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { fragmentar } from "../_shared/fragmentar.ts";
import { extension, extraerTexto, FormatoNoSoportado, mensajeSinTexto, pareceHtml, sitioNoSoportado } from "../_shared/texto.ts";
import { comoVector, embeber } from "../_shared/embeddings.ts";
import { CORS, error, igualesSeguro, json, sha256Hex } from "../_shared/http.ts";

const MAX_BYTES = 20 * 1024 * 1024; // 20 MB, igual que el bucket
// Tiempo máximo (ms) dedicado a embeddings por llamada. Siempre se calcula al menos uno.
const PRESUPUESTO_EMBEDDINGS_MS = Number(Deno.env.get("PRESUPUESTO_EMBEDDINGS_MS") ?? "700");
// Una obra que lleva más que esto en "procesando" se considera atascada.
const MINUTOS_ATASCADA = 10;
const REGLAS = ["libre", "de_pago", "prohibido"] as const;
type Regla = typeof REGLAS[number];

type Identidad = { modo: "ingesta" } | { modo: "creador"; creadorId: string };

interface DatosObra {
  creador_id?: string;
  titulo?: string;
  regla?: string;
  precio_por_consulta?: number | string;
  tema?: string;
  idioma?: string;
  url?: string;
  contenido?: string;
  guid_rss?: string;
  publicado_en?: string;
  origen?: string;
}

class ErrorHttp extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public extra: Record<string, unknown> = {}) {
    super(mensaje);
  }
}

const admin = (): SupabaseClient =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

// ---------------------------------------------------------------------
// Autenticación
// ---------------------------------------------------------------------
async function identificar(req: Request, db: SupabaseClient): Promise<Identidad> {
  const llave = req.headers.get("x-eco-ingesta-key");
  const secreto = Deno.env.get("INGESTA_SECRET");
  if (llave) {
    if (secreto && igualesSeguro(llave, secreto)) return { modo: "ingesta" };
    throw new ErrorHttp(401, "llave_invalida", "x-eco-ingesta-key no es válida.");
  }

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new ErrorHttp(401, "sin_autenticacion", "Falta Authorization: Bearer <JWT> o x-eco-ingesta-key.");

  const { data, error: e } = await db.auth.getUser(token);
  if (e || !data.user) throw new ErrorHttp(401, "jwt_invalido", "La sesión no es válida o expiró.");

  const { data: creador } = await db.from("creadores").select("id").eq("user_id", data.user.id).maybeSingle();
  if (!creador) throw new ErrorHttp(403, "sin_perfil", "El usuario no tiene perfil de creador.");
  return { modo: "creador", creadorId: creador.id };
}

function soloIngesta(id: Identidad) {
  if (id.modo !== "ingesta") throw new ErrorHttp(403, "solo_ingesta", "Este endpoint es solo para n8n/scripts.");
}

// ---------------------------------------------------------------------
// Lectura de la petición
// ---------------------------------------------------------------------
async function leerEntrada(req: Request): Promise<{ datos: DatosObra; archivo: File | null }> {
  const tipo = req.headers.get("content-type") ?? "";
  if (tipo.includes("multipart/form-data")) {
    const form = await req.formData();
    const archivo = form.get("archivo");
    const datos: DatosObra = {};
    for (const [clave, valor] of form.entries()) {
      if (clave !== "archivo" && typeof valor === "string") (datos as Record<string, string>)[clave] = valor;
    }
    return { datos, archivo: archivo instanceof File ? archivo : null };
  }
  if (tipo.includes("application/json")) {
    try {
      return { datos: await req.json(), archivo: null };
    } catch {
      throw new ErrorHttp(400, "json_invalido", "El cuerpo no es JSON válido.");
    }
  }
  throw new ErrorHttp(415, "content_type", "Usa multipart/form-data (con 'archivo') o application/json.");
}

async function descargar(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
  if (!/^https?:\/\//i.test(url)) {
    throw new ErrorHttp(400, "url_invalida", "La URL debe empezar con http:// o https://.");
  }
  const sitio = sitioNoSoportado(url);
  if (sitio) {
    throw new ErrorHttp(422, "url_no_soportada",
      `No se pueden registrar obras desde ${sitio}: su página no trae el contenido de la obra. ` +
      "Usa la URL de un artículo público o sube el archivo.", { sitio });
  }
  let respuesta: Response;
  try {
    respuesta = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "ECO-ingesta/0.1" } });
  } catch {
    throw new ErrorHttp(422, "url_inaccesible", `No se pudo descargar ${url}`);
  }
  if (!respuesta.ok) throw new ErrorHttp(422, "url_inaccesible", `La URL respondió ${respuesta.status}`);
  const bytes = new Uint8Array(await respuesta.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) throw new ErrorHttp(413, "muy_grande", "El archivo supera 20 MB.");
  return { bytes, mime: respuesta.headers.get("content-type") ?? "text/html" };
}

function resolverRegla(datos: DatosObra, creador: { regla_por_defecto: Regla; precio_por_defecto: number }) {
  const regla = (datos.regla ?? creador.regla_por_defecto) as Regla;
  if (!REGLAS.includes(regla)) {
    throw new ErrorHttp(400, "regla_invalida", `regla debe ser una de: ${REGLAS.join(", ")}.`);
  }
  let precio: number;
  if (datos.precio_por_consulta !== undefined && datos.precio_por_consulta !== "") {
    precio = Number(datos.precio_por_consulta);
    if (!Number.isFinite(precio) || precio < 0) {
      throw new ErrorHttp(400, "precio_invalido", "precio_por_consulta debe ser un número ≥ 0.");
    }
  } else {
    precio = regla === "de_pago" ? Number(creador.precio_por_defecto) : 0;
  }
  if (regla === "de_pago" && precio <= 0) {
    throw new ErrorHttp(400, "precio_invalido", "Una obra de pago necesita precio_por_consulta > 0.");
  }
  return { regla, precio: regla === "de_pago" ? precio : 0 };
}

// ---------------------------------------------------------------------
// POST /obras
// ---------------------------------------------------------------------
async function crearObra(req: Request, db: SupabaseClient, id: Identidad): Promise<Response> {
  const { datos, archivo } = await leerEntrada(req);
  const advertencias: string[] = [];

  // 1. ¿De quién es la obra?
  let creadorId: string;
  if (id.modo === "creador") {
    if (datos.creador_id && datos.creador_id !== id.creadorId) {
      throw new ErrorHttp(403, "creador_ajeno", "No puedes registrar obras a nombre de otro creador.");
    }
    creadorId = id.creadorId;
  } else {
    if (!datos.creador_id) throw new ErrorHttp(400, "falta_creador", "Con x-eco-ingesta-key debes enviar creador_id.");
    creadorId = datos.creador_id;
  }
  const { data: creador } = await db.from("creadores")
    .select("id, regla_por_defecto, precio_por_defecto").eq("id", creadorId).maybeSingle();
  if (!creador) throw new ErrorHttp(404, "creador_no_existe", `No existe el creador ${creadorId}.`);

  // 2. Bytes del original
  let bytes: Uint8Array, mime: string, nombre: string | undefined;
  let origen: "subida" | "rss" | "enlace";
  if (archivo) {
    if (archivo.size > MAX_BYTES) throw new ErrorHttp(413, "muy_grande", "El archivo supera 20 MB.");
    bytes = new Uint8Array(await archivo.arrayBuffer());
    mime = archivo.type || "application/octet-stream";
    nombre = archivo.name;
    origen = "subida";
  } else if (datos.contenido?.trim()) {
    bytes = new TextEncoder().encode(datos.contenido);
    mime = pareceHtml(datos.contenido) ? "text/html" : "text/plain";
    origen = datos.guid_rss || datos.origen === "rss" ? "rss" : "subida";
  } else if (datos.url) {
    ({ bytes, mime } = await descargar(datos.url));
    origen = "enlace";
  } else {
    throw new ErrorHttp(400, "sin_contenido", "Envía 'archivo', 'contenido' o 'url'.");
  }

  const titulo = (datos.titulo ?? nombre?.replace(/\.[^.]+$/, "") ?? "").trim();
  if (!titulo) throw new ErrorHttp(400, "falta_titulo", "Falta 'titulo'.");
  const { regla, precio } = resolverRegla(datos, creador);

  // 3. Huella (hash) y duplicados
  const hash = await sha256Hex(bytes);
  const columnas = "id, estado, creado_en, storage_path";
  const { data: mismoHash } = await db.from("obras").select(columnas)
    .eq("creador_id", creadorId).eq("hash_sha256", hash).limit(1).maybeSingle();
  const { data: mismoGuid } = datos.guid_rss
    ? await db.from("obras").select(columnas).eq("creador_id", creadorId).eq("guid_rss", datos.guid_rss).limit(1).maybeSingle()
    : { data: null };
  const existente = mismoHash ?? mismoGuid;
  if (existente) {
    // Un registro que falló (o quedó atascado) no debe impedir volver a subir la obra: se reemplaza.
    if (!(await reemplazarSiFallo(db, existente))) {
      throw new ErrorHttp(409, "obra_duplicada", "Esta obra ya está registrada.", { obra_id: existente.id });
    }
    advertencias.push("Se reemplazó un registro anterior de esta obra que no se había procesado bien.");
  }

  // 4. Texto consultable
  let extraida: { tipo: "texto" | "audio" | "video" | "imagen"; texto: string | null };
  try {
    extraida = await extraerTexto(bytes, mime, nombre);
  } catch (e) {
    if (e instanceof FormatoNoSoportado) throw new ErrorHttp(415, "formato_no_soportado", e.message);
    throw new ErrorHttp(422, "no_se_pudo_leer", `No se pudo leer el archivo: ${(e as Error).message}`);
  }

  // 5. Original a Storage
  const obraId = crypto.randomUUID();
  const storagePath = `${creadorId}/${obraId}/original.${extension(nombre, mime)}`;
  const { error: errSubida } = await db.storage.from("originales")
    .upload(storagePath, bytes, { contentType: mime, upsert: false });
  if (errSubida) throw new ErrorHttp(500, "storage", `No se pudo guardar el original: ${errSubida.message}`);

  // 6. Registro de la obra (sellado_en lo pone la base de datos: es el sello de tiempo)
  const { data: obra, error: errObra } = await db.from("obras").insert({
    id: obraId,
    creador_id: creadorId,
    titulo,
    tipo: extraida.tipo,
    origen,
    url_origen: datos.url ?? null,
    guid_rss: datos.guid_rss ?? null,
    storage_path: storagePath,
    mime_type: mime,
    hash_sha256: hash,
    publicado_en: datos.publicado_en ?? null,
    regla,
    precio_por_consulta: precio,
    idioma: datos.idioma ?? "es",
    tema: datos.tema ?? null,
    estado: "procesando",
  }).select("id, titulo, tipo, regla, precio_por_consulta, hash_sha256, sellado_en, storage_path").single();

  if (errObra) {
    await db.storage.from("originales").remove([storagePath]);
    if (errObra.code === "23505") throw new ErrorHttp(409, "obra_duplicada", "Esta obra ya está registrada.");
    throw new ErrorHttp(500, "bd", errObra.message);
  }

  // 7. Fragmentos SIN embedding y obra "lista". Esto es barato y ya no puede quedar a medias.
  let filas: { obra_id: string; orden: number; contenido: string }[];
  let estado: "lista" | "error";
  try {
    const textos = extraida.texto ? fragmentar(extraida.texto) : [];
    filas = textos.map((contenido, orden) => ({ obra_id: obraId, orden, contenido }));
    if (filas.length) {
      const { error: errFrag } = await db.from("fragmentos").insert(filas);
      if (errFrag) throw new Error(errFrag.message);
    }
    let mensajeError: string | null = null;
    if (extraida.tipo === "texto" && filas.length === 0) {
      mensajeError = mensajeSinTexto(origen, mime);
      advertencias.push(mensajeError);
    }
    if (extraida.tipo !== "texto") {
      advertencias.push(`Obra de tipo ${extraida.tipo}: registrada con hash y sello; la transcripción es una fase posterior.`);
    }
    estado = mensajeError ? "error" : "lista";
    const { error: errEstado } = await db.from("obras")
      .update({ estado, num_fragmentos: filas.length, error: mensajeError }).eq("id", obraId);
    if (errEstado) throw new Error(errEstado.message);
  } catch (e) {
    await db.from("obras").update({ estado: "error", error: (e as Error).message }).eq("id", obraId);
    throw new ErrorHttp(500, "fragmentacion", `La obra se registró pero falló la fragmentación: ${(e as Error).message}`, { obra_id: obraId });
  }

  // 8. Embeddings después de responder. Si el runtime corta por CPU, lo pendiente lo termina /obras/reindexar.
  if (filas.length) {
    enSegundoPlano(completarEmbeddings(db, { obraId }).then((r) => {
      if (r.errores.length) console.error("embeddings /obras", obraId, r.errores);
    }));
    advertencias.push(
      "Los embeddings se calculan en segundo plano. La obra ya está registrada; " +
        "/consulta la encontrará en cuanto terminen (normalmente en 1 o 2 minutos).",
    );
  }

  return json({
    obra: { ...obra, estado, num_fragmentos: filas.length },
    fragmentos_sin_embedding: filas.length,
    advertencias,
  }, 201);
}

// ---------------------------------------------------------------------
// Utilidades de embeddings y de registros fallidos
// ---------------------------------------------------------------------

/** Ejecuta una tarea después de responder (EdgeRuntime.waitUntil); fuera del runtime, la espera. */
function enSegundoPlano(tarea: Promise<unknown>) {
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(tarea);
  else tarea.catch((e) => console.error(e));
}

/**
 * Calcula embeddings pendientes, uno por uno, guardando cada uno en cuanto termina.
 * Se detiene al agotar el presupuesto de tiempo (siempre hace al menos uno), así
 * nunca pierde trabajo aunque el runtime corte la función.
 */
async function completarEmbeddings(
  db: SupabaseClient,
  { obraId, limite = 50 }: { obraId?: string; limite?: number },
): Promise<{ procesados: number; errores: string[] }> {
  let consulta = db.from("fragmentos").select("id, contenido").is("embedding", null);
  if (obraId) consulta = consulta.eq("obra_id", obraId);
  const { data: pendientes, error: e } = await consulta.order("id").limit(limite);
  if (e) return { procesados: 0, errores: [e.message] };

  const inicio = performance.now();
  let procesados = 0;
  const errores: string[] = [];
  for (const f of pendientes ?? []) {
    if (procesados + errores.length > 0 && performance.now() - inicio > PRESUPUESTO_EMBEDDINGS_MS) break;
    try {
      const { error: eu } = await db.from("fragmentos")
        .update({ embedding: comoVector(await embeber(f.contenido)) }).eq("id", f.id);
      if (eu) throw new Error(eu.message);
      procesados++;
    } catch (err) {
      errores.push(`fragmento ${f.id}: ${(err as Error).message}`);
    }
  }
  return { procesados, errores };
}

/**
 * Si el registro existente falló (estado "error") o quedó atascado en "procesando",
 * lo borra junto con su original para permitir subir la obra otra vez. Devuelve true si lo reemplazó.
 */
async function reemplazarSiFallo(
  db: SupabaseClient,
  existente: { id: string; estado: string; creado_en: string; storage_path: string | null },
): Promise<boolean> {
  const atascada = existente.estado === "procesando" &&
    Date.now() - new Date(existente.creado_en).getTime() > MINUTOS_ATASCADA * 60_000;
  if (existente.estado !== "error" && !atascada) return false;

  const { error: e } = await db.from("obras").delete().eq("id", existente.id);
  if (e) {
    console.error("no se pudo reemplazar la obra fallida", existente.id, e.message);
    return false; // por ejemplo, si otra tabla la referencia: se responde 409 como antes
  }
  if (existente.storage_path) await db.storage.from("originales").remove([existente.storage_path]);
  return true;
}

// ---------------------------------------------------------------------
// GET /obras/feeds   y   POST /obras/reindexar
// ---------------------------------------------------------------------
async function feeds(db: SupabaseClient): Promise<Response> {
  const { data, error: e } = await db.from("creadores").select("id, nombre, rss_url").not("rss_url", "is", null);
  if (e) throw new ErrorHttp(500, "bd", e.message);
  return json((data ?? [])
    .filter((c) => /^https?:\/\//i.test(c.rss_url ?? "")) // n8n solo descarga direcciones web
    .map((c) => ({ creador_id: c.id, nombre: c.nombre, rss_url: c.rss_url })));
}

async function reindexar(req: Request, db: SupabaseClient): Promise<Response> {
  const limite = Math.min(Math.max(Number(new URL(req.url).searchParams.get("limite") ?? "10") || 10, 1), 50);
  const { procesados, errores } = await completarEmbeddings(db, { limite });
  const { count } = await db.from("fragmentos").select("id", { count: "exact", head: true }).is("embedding", null);
  return json({ procesados, pendientes: count ?? null, errores: errores.slice(0, 5) });
}

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ruta = new URL(req.url).pathname.replace(/\/+$/, "");
  try {
    const db = admin();
    const id = await identificar(req, db);

    if (req.method === "GET" && ruta.endsWith("/feeds")) {
      soloIngesta(id);
      return await feeds(db);
    }
    if (req.method === "POST" && ruta.endsWith("/reindexar")) {
      soloIngesta(id);
      return await reindexar(req, db);
    }
    if (req.method === "POST" && ruta.endsWith("/obras")) return await crearObra(req, db, id);

    return error(404, "ruta_no_encontrada", `${req.method} ${ruta} no existe.`);
  } catch (e) {
    if (e instanceof ErrorHttp) return error(e.status, e.codigo, e.message, e.extra);
    console.error(e);
    return error(500, "interno", "Error interno.");
  }
});
