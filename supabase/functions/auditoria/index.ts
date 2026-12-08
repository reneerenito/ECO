// Edge Function `auditoria` (Persona 4). Rutas en design §10. Despliegue: `--no-verify-jwt`, porque se
// autentica con `x-eco-ingesta-key` (solo n8n y el operador), salvo `baja` (token HMAC) y `canarios/nota`
// (JWT del dueno de la obra, verificado en codigo).
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { embeber } from "../_shared/embeddings.ts";
import { leerEntornoDeDeno, validarConfig } from "./config.ts";
import { configMockDeCorrida } from "./corridas.ts";
import { crearManejador } from "./manejador.ts";
import { SembradorFragmentos, SembradorSimulado } from "./sembrador.ts";

const resultadoConfig = validarConfig(leerEntornoDeDeno());
const config = resultadoConfig.config;
const sql = postgres(config?.dbUrl ?? "postgresql://invalida", {
  max: 4,
  prepare: false,
  onnotice: () => {},
});

const admin = config === null ? null : createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const manejador = crearManejador({
  resultadoConfig,
  sql,
  // solo para GET /auditoria/canarios/nota/{obra}, con el JWT del dueno de la obra
  verificarJwt: async (token) => {
    if (admin === null) return null;
    const { data, error } = await admin.auth.getUser(token);
    return error || !data.user ? null : data.user.id;
  },
  motor: {
    fabricaSembrador: (rpc, modo) =>
      modo === "real" ? new SembradorFragmentos(rpc, embeber) : new SembradorSimulado(rpc),
    configMockDe: (corridaId) =>
      configMockDeCorrida(sql, corridaId, config?.mockProbabilidad ?? 0, config?.mockSemilla ?? 1),
  },
});

Deno.serve(manejador);
