// Variables públicas de Supabase. Se escriben completas (process.env.NEXT_PUBLIC_...) para que Next
// pueda incrustarlas en el código del navegador. Aquí NUNCA se leen llaves secretas.

export function entornoSupabase(): { url: string; llavePublica: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llavePublica = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !llavePublica) {
    throw new Error(
      "Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Copia web/.env.example a web/.env.local.",
    );
  }
  return { url, llavePublica };
}
