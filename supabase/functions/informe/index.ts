// Edge Function `informe` (Persona 4). `GET /informe/v1/{creador}` y alias `/informe/{creador}`.
// Se despliega con `--no-verify-jwt`: acepta JWT de titular o `x-eco-ingesta-key`, y valida la propiedad
// en codigo (design §11). Contrato: docs/auditoria/informe-contrato.md.
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { leerEntornoDeDeno, validarConfig } from "../auditoria/config.ts";
import { crearManejadorInforme } from "./manejador.ts";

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

Deno.serve(crearManejadorInforme({
  resultadoConfig,
  sql,
  verificarJwt: async (token) => {
    if (admin === null) return null;
    const { data, error } = await admin.auth.getUser(token);
    return error || !data.user ? null : data.user.id;
  },
}));
