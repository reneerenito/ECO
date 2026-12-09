// Lectura del informe de auditoría (P4) desde el SERVIDOR del panel, con el JWT del titular.
// Nunca usa x-eco-ingesta-key ni INGESTA_SECRET (no existen en web/), ni pide modo=simulado.
import "server-only";
import {
  MAXIMO_PAGINAS,
  interpretarFalloInforme,
  leerInforme,
  unirPaginas,
  urlInforme,
  type FalloInforme,
  type Informe,
} from "@/lib/auditoria";
import { entornoSupabase } from "@/lib/supabase/entorno";
import { crearClienteServidor } from "@/lib/supabase/servidor";

export type ResultadoInformeServidor =
  | { ok: true; informe: Informe; truncado: boolean }
  | { ok: false; fallo: FalloInforme };

/**
 * Recorre las páginas del informe (hasta MAXIMO_PAGINAS) del titular `creadorId`.
 * `creadorId` debe salir de obtenerTitular(); aun así, /informe comprueba que el JWT sea su dueño (403).
 */
export async function obtenerInforme(creadorId: string, mes: string | null): Promise<ResultadoInformeServidor> {
  const supabase = await crearClienteServidor();
  // La sesión ya se validó con getClaims() en obtenerTitular(). Aquí solo se toma el token para
  // reenviarlo; /informe lo vuelve a verificar por su cuenta.
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, fallo: { tipo: "sesion" } };

  const { url, llavePublica } = entornoSupabase();
  const paginas: Informe[] = [];
  let cursor: string | null = null;

  try {
    do {
      const respuesta = await fetch(urlInforme(url, creadorId, { mes, cursor }), {
        headers: { Authorization: `Bearer ${token}`, apikey: llavePublica },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const cuerpo: unknown = await respuesta.json().catch(() => null);
      if (!respuesta.ok) return { ok: false, fallo: interpretarFalloInforme(respuesta.status, cuerpo) };

      const pagina = leerInforme(cuerpo);
      if (!pagina) return { ok: false, fallo: { tipo: "no_disponible" } };
      paginas.push(pagina);
      cursor = pagina.pagina.siguiente_cursor;
    } while (cursor && paginas.length < MAXIMO_PAGINAS);
  } catch {
    return { ok: false, fallo: { tipo: "no_disponible" } };
  }

  return { ok: true, informe: unirPaginas(paginas), truncado: cursor !== null };
}
