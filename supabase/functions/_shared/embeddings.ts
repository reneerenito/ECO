// Embeddings con el modelo gte-small integrado en Supabase Edge Runtime.
// 384 dimensiones, sin API externa ni costo por token.
// La Persona 2 debe usar ESTA misma función para la pregunta en /consulta,
// si no, los vectores no son comparables.

export const DIMENSIONES = 384;

// deno-lint-ignore no-explicit-any
let sesion: any = null;

export async function embeber(texto: string): Promise<number[]> {
  // deno-lint-ignore no-explicit-any
  const ai = (globalThis as any).Supabase?.ai;
  if (!ai) throw new Error("Supabase.ai no está disponible (¿corriendo fuera de Edge Runtime?)");
  sesion ??= new ai.Session("gte-small");
  const vector = await sesion.run(texto, { mean_pool: true, normalize: true });
  const arreglo = Array.from(vector as ArrayLike<number>);
  if (arreglo.length !== DIMENSIONES) {
    throw new Error(`Embedding de ${arreglo.length} dimensiones; se esperaban ${DIMENSIONES}`);
  }
  return arreglo;
}

/** Formato que acepta pgvector: "[0.1,0.2,...]" */
export const comoVector = (v: number[]) => JSON.stringify(v);
