// =====================================================================
// ECO · Edge Function "consulta"  (dueño: Persona 2)
//
//   POST /consulta   una app, agente o IA pregunta algo y recibe fragmentos
//                    de obras con atribución, respetando el semáforo:
//                      * libre     → se entrega
//                      * de_pago   → 402 con precio, hasta que acepte pagar
//                      * prohibido → nunca se entrega
//
// Autenticación: header  x-api-key: <llave del comprador>
//   Se compara el SHA-256 de la llave con api_keys.key_hash (nunca se
//   guarda la llave en claro). Se despliega con --no-verify-jwt porque los
//   compradores no tienen sesión de Supabase.
//
// Cuerpo (JSON):
//   pregunta       texto, obligatorio
//   n              cuántos fragmentos (1–50, por defecto 5)
//   obra_id        opcional: consultar solo una obra específica
//   aceptar_pago   true para pagar (simulado) lo de pago
//   precio_maximo  USD que el comprador acepta pagar en esta consulta
//
// La lógica del semáforo está en semaforo.ts (sin base de datos, con pruebas).
// Contrato completo: docs/openapi.yaml
// =====================================================================

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { comoVector, embeber } from "../_shared/embeddings.ts";
import { CORS, error, json, sha256Hex } from "../_shared/http.ts";
import { aplicarSemaforo, type FilaConsulta, filtrarRelevantes, type FragmentoBuscado } from "./semaforo.ts";

const MAX_PREGUNTA = 2000;
const MAX_N = 50;
// Filtro de relevancia (ver filtrarRelevantes en semaforo.ts). Calibrado el 6 dic 2026 con las
// preguntas de la sección A de pruebas/consulta_curls.txt: sin relación ≤ 0.83, relevantes 0.87–0.93.
// Se ajusta aquí y se vuelve a desplegar (nuestro rol en Supabase no puede poner secretos).
const SIMILITUD_MINIMA = 0.86;   // mínimo absoluto
const MARGEN_SIMILITUD = 0.04;   // y a lo más 0.04 debajo del mejor fragmento
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// El CORS compartido no incluye x-api-key; lo agregamos solo para esta función.
const CORS_CONSULTA = {
  ...CORS,
  "Access-Control-Allow-Headers": `${CORS["Access-Control-Allow-Headers"]}, x-api-key`,
};

class ErrorHttp extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public extra: Record<string, unknown> = {}) {
    super(mensaje);
  }
}

const admin = (): SupabaseClient =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

interface Llave {
  id: string;
  comprador_id: string;
  limite_por_minuto: number;
  limite_por_dia: number;
}

interface Peticion {
  pregunta: string;
  n: number;
  obra_id: string | null;
  aceptar_pago: boolean;
  precio_maximo: number | null;
}

// ---------------------------------------------------------------------
// 1. API key
// ---------------------------------------------------------------------
async function validarLlave(req: Request, db: SupabaseClient): Promise<Llave> {
  const llave = req.headers.get("x-api-key")?.trim();
  if (!llave) throw new ErrorHttp(401, "sin_api_key", "Falta el header x-api-key.");

  const hash = await sha256Hex(new TextEncoder().encode(llave));
  const { data, error: e } = await db
    .from("api_keys")
    .select("id, comprador_id, activa, revocada_en, limite_por_minuto, limite_por_dia, compradores(activo)")
    .eq("key_hash", hash)
    .maybeSingle();
  if (e) throw new Error(`api_keys: ${e.message}`);

  // deno-lint-ignore no-explicit-any
  const comprador = (data as any)?.compradores;
  if (!data || !data.activa || data.revocada_en || !comprador?.activo) {
    throw new ErrorHttp(401, "api_key_invalida", "La API key no existe, está revocada o el comprador está inactivo.");
  }
  return data as Llave;
}

// ---------------------------------------------------------------------
// 2. Cuerpo de la petición
// ---------------------------------------------------------------------
async function leerPeticion(req: Request): Promise<Peticion> {
  // deno-lint-ignore no-explicit-any
  let cuerpo: any;
  try {
    cuerpo = await req.json();
  } catch {
    throw new ErrorHttp(400, "json_invalido", "El cuerpo debe ser JSON.");
  }

  const pregunta = typeof cuerpo?.pregunta === "string" ? cuerpo.pregunta.trim() : "";
  if (!pregunta) throw new ErrorHttp(400, "falta_pregunta", "El campo pregunta es obligatorio.");
  if (pregunta.length > MAX_PREGUNTA) {
    throw new ErrorHttp(400, "pregunta_muy_larga", `La pregunta no puede pasar de ${MAX_PREGUNTA} caracteres.`);
  }

  const n = cuerpo.n === undefined ? 5 : Number(cuerpo.n);
  if (!Number.isInteger(n) || n < 1 || n > MAX_N) {
    throw new ErrorHttp(400, "n_invalido", `n debe ser un entero entre 1 y ${MAX_N}.`);
  }

  const obra_id = cuerpo.obra_id ?? null;
  if (obra_id !== null && (typeof obra_id !== "string" || !UUID.test(obra_id))) {
    throw new ErrorHttp(400, "obra_id_invalido", "obra_id debe ser un UUID.");
  }

  if (cuerpo.aceptar_pago !== undefined && typeof cuerpo.aceptar_pago !== "boolean") {
    throw new ErrorHttp(400, "aceptar_pago_invalido", "aceptar_pago debe ser true o false.");
  }

  const precio_maximo = cuerpo.precio_maximo === undefined || cuerpo.precio_maximo === null
    ? null
    : Number(cuerpo.precio_maximo);
  if (precio_maximo !== null && (!Number.isFinite(precio_maximo) || precio_maximo < 0)) {
    throw new ErrorHttp(400, "precio_maximo_invalido", "precio_maximo debe ser un número mayor o igual a 0.");
  }

  return { pregunta, n, obra_id, aceptar_pago: cuerpo.aceptar_pago === true, precio_maximo };
}

// ---------------------------------------------------------------------
// 3. Límite de uso: se cuentan llamadas (solicitud_id distintos), no filas
// ---------------------------------------------------------------------
async function contarSolicitudes(db: SupabaseClient, apiKeyId: string, desde: Date, tope: number): Promise<number> {
  const vistas = new Set<string>();
  const PAGINA = 1000;
  for (let inicio = 0; vistas.size <= tope; inicio += PAGINA) {
    const { data, error: e } = await db
      .from("consultas")
      .select("solicitud_id")
      .eq("api_key_id", apiKeyId)
      .gte("creado_en", desde.toISOString())
      .order("id", { ascending: false })
      .range(inicio, inicio + PAGINA - 1);
    if (e) throw new Error(`consultas: ${e.message}`);
    for (const fila of data ?? []) vistas.add(fila.solicitud_id);
    if (!data || data.length < PAGINA) break;
  }
  return vistas.size;
}

async function revisarLimites(db: SupabaseClient, llave: Llave) {
  const ahora = Date.now();
  const porMinuto = await contarSolicitudes(db, llave.id, new Date(ahora - 60_000), llave.limite_por_minuto);
  if (porMinuto >= llave.limite_por_minuto) {
    throw new ErrorHttp(429, "limite_por_minuto", `Límite de ${llave.limite_por_minuto} consultas por minuto alcanzado.`, {
      reintentar_en_segundos: 60,
    });
  }
  const porDia = await contarSolicitudes(db, llave.id, new Date(ahora - 86_400_000), llave.limite_por_dia);
  if (porDia >= llave.limite_por_dia) {
    throw new ErrorHttp(429, "limite_por_dia", `Límite de ${llave.limite_por_dia} consultas por día alcanzado.`);
  }
}

// ---------------------------------------------------------------------
// 4. Registro en `consultas` (contrato con la Persona 3)
// ---------------------------------------------------------------------
async function registrar(db: SupabaseClient, llave: Llave, solicitudId: string, pregunta: string, filas: FilaConsulta[]) {
  const { error: e } = await db.from("consultas").insert(
    filas.map((f) => ({
      solicitud_id: solicitudId,
      comprador_id: llave.comprador_id,
      api_key_id: llave.id,
      pregunta,
      ...f,
    })),
  );
  // Si no se pudo registrar, no se entrega nada: no puede haber uso sin registro.
  if (e) throw new Error(`No se pudo registrar la consulta: ${e.message}`);
  await db.from("api_keys").update({ ultimo_uso_en: new Date().toISOString() }).eq("id", llave.id);
}

// ---------------------------------------------------------------------
// 5. Obra específica (obra_id): se revisa antes de buscar
// ---------------------------------------------------------------------
async function revisarObra(db: SupabaseClient, obraId: string, llave: Llave, solicitudId: string, pregunta: string) {
  const { data: obra, error: e } = await db.from("obras").select("id, titulo, regla, estado").eq("id", obraId).maybeSingle();
  if (e) throw new Error(`obras: ${e.message}`);
  if (!obra || obra.estado === "retirada") throw new ErrorHttp(404, "obra_no_encontrada", "La obra no existe.");
  if (obra.regla === "prohibido") {
    await registrar(db, llave, solicitudId, pregunta, [
      { obra_id: obra.id, fragmento_id: null, resultado: "prohibida", costo: 0, pagada: false },
    ]);
    throw new ErrorHttp(403, "obra_prohibida", "El creador no permite que esta obra se consulte.", { solicitud_id: solicitudId });
  }
  if (obra.estado !== "lista") {
    throw new ErrorHttp(409, "obra_no_disponible", `La obra está en estado "${obra.estado}" y todavía no se puede consultar.`);
  }
}

// ---------------------------------------------------------------------
// POST /consulta
// ---------------------------------------------------------------------
async function consultar(req: Request, db: SupabaseClient): Promise<Response> {
  const llave = await validarLlave(req, db);
  const peticion = await leerPeticion(req);
  await revisarLimites(db, llave);

  const solicitudId = crypto.randomUUID();
  if (peticion.obra_id) await revisarObra(db, peticion.obra_id, llave, solicitudId, peticion.pregunta);

  // Embedding de la pregunta con el MISMO modelo que /obras. Si falla, se busca solo por texto.
  let vector: string | null = null;
  try {
    vector = comoVector(await embeber(peticion.pregunta));
  } catch (e) {
    console.warn("Sin embedding, se busca solo por texto:", (e as Error).message);
  }

  const { data, error: e } = await db.rpc("buscar_fragmentos", {
    pregunta: peticion.pregunta,
    n: peticion.n,
    pregunta_embedding: vector,
    solo_obra: peticion.obra_id,
  });
  if (e) throw new Error(`buscar_fragmentos: ${e.message}`);

  const relevantes = filtrarRelevantes((data ?? []) as FragmentoBuscado[], SIMILITUD_MINIMA, vector !== null, MARGEN_SIMILITUD);
  const decision = aplicarSemaforo(relevantes, peticion);
  await registrar(db, llave, solicitudId, peticion.pregunta, decision.filas);

  if (decision.tipo === "pago_requerido") {
    return json({
      error: {
        codigo: "pago_requerido",
        mensaje: "Hay obras de pago. Repite la petición con aceptar_pago: true y precio_maximo >= precio.",
      },
      solicitud_id: solicitudId,
      precio: decision.precio,
      moneda: "USD",
      obras_de_pago: decision.obras_de_pago.map((o) => o.obra_id),
      detalle_obras_de_pago: decision.obras_de_pago,
      fragmentos_libres: decision.fragmentos_libres,
    }, 402);
  }

  return json({
    solicitud_id: solicitudId,
    costo_total: decision.costo_total,
    moneda: "USD",
    fragmentos: decision.fragmentos,
  });
}

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_CONSULTA });
  try {
    if (req.method !== "POST") throw new ErrorHttp(405, "metodo_no_permitido", "Usa POST /consulta.");
    return await consultar(req, admin());
  } catch (e) {
    if (e instanceof ErrorHttp) return error(e.status, e.codigo, e.message, e.extra);
    console.error(e);
    return error(500, "interno", "Error interno.");
  }
});
