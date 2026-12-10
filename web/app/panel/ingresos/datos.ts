// Lecturas de ingresos compartidas por la página Ingresos y el Resumen del panel.
// (Antes vivían dentro de ingresos/page.tsx; se movieron sin cambios para no duplicarlas: un
// page.tsx de Next no puede exportar funciones propias.)
import { COLUMNAS_CONSULTAS_INGRESOS } from "@/lib/columnas";
import type { FilaConsultaIngreso } from "@/lib/ingresos";
import type { crearClienteServidor } from "@/lib/supabase/servidor";

const PAGINA_POSTGREST = 1000; // max_rows de supabase/config.jsonc

type Cliente = Awaited<ReturnType<typeof crearClienteServidor>>;

/** Lee las consultas cobradas desde `desde`, en páginas de 1000 (límite de PostgREST). */
export async function consultasCobradas(supabase: Cliente, desde: string): Promise<FilaConsultaIngreso[] | null> {
  const filas: FilaConsultaIngreso[] = [];
  for (let inicio = 0; ; inicio += PAGINA_POSTGREST) {
    const { data, error } = await supabase
      .from("consultas")
      .select(COLUMNAS_CONSULTAS_INGRESOS)
      .eq("resultado", "respondida")
      .eq("pagada", true)
      .gte("creado_en", desde)
      .order("id")
      .range(inicio, inicio + PAGINA_POSTGREST - 1)
      .returns<FilaConsultaIngreso[]>();
    if (error) return null;
    filas.push(...(data ?? []));
    if (!data || data.length < PAGINA_POSTGREST) return filas;
  }
}
