// Cliente de Supabase para componentes del navegador ("use client").
// Usa la llave publishable y la sesión guardada en cookies por @supabase/ssr; la RLS limita lo que
// puede ver el creador.
import { createBrowserClient } from "@supabase/ssr";
import { entornoSupabase } from "./entorno";

export function crearClienteNavegador() {
  const { url, llavePublica } = entornoSupabase();
  return createBrowserClient(url, llavePublica);
}
