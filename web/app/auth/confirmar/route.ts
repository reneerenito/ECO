// GET /auth/confirmar: destino del enlace del correo de confirmación.
//
// Acepta las dos formas en que Supabase puede mandar al usuario de vuelta:
//  * ?token_hash=...&type=signup|email  → verifyOtp (plantilla de correo con TokenHash)
//  * ?code=...                           → exchangeCodeForSession (flujo PKCE por defecto de @supabase/ssr;
//                                          requiere abrir el enlace en el mismo navegador del registro)
// Al confirmar, los triggers de la base (alta_creador / auditoria_al_confirmar_correo) enlazan la
// cuenta con su fila de `creadores`.
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { RUTA_INGRESAR, rutaSegura } from "@/lib/rutas";
import { crearClienteServidor } from "@/lib/supabase/servidor";

const TIPOS_OTP: readonly EmailOtpType[] = ["signup", "email", "invite", "magiclink", "recovery", "email_change"];

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const destino = rutaSegura(searchParams.get("next"));
  const tokenHash = searchParams.get("token_hash");
  const tipo = searchParams.get("type");
  const codigo = searchParams.get("code");

  const supabase = await crearClienteServidor();
  let ok = false;

  if (tokenHash && tipo && (TIPOS_OTP as readonly string[]).includes(tipo)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tipo as EmailOtpType });
    ok = !error;
  } else if (codigo) {
    const { error } = await supabase.auth.exchangeCodeForSession(codigo);
    ok = !error;
  }

  // Redirección RELATIVA: el navegador la resuelve contra el sitio donde ya está (127.0.0.1 o
  // localhost). Con una absoluta, Next puede cambiar el host y la cookie de sesión no viajaría.
  // `destino` ya pasó por rutaSegura, así que es una ruta interna.
  return redireccionRelativa(ok ? destino : `${RUTA_INGRESAR}?error=enlace_invalido`);
}

function redireccionRelativa(ruta: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: ruta, "Cache-Control": "no-store" } });
}
