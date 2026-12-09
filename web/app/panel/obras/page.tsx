import Link from "next/link";
import { Aviso } from "@/components/campo";
import { InsigniaEstado, InsigniaRegla } from "@/components/insignias";
import { COLUMNAS_OBRAS } from "@/lib/columnas";
import { formatearDinero, formatearFecha } from "@/lib/formato";
import type { Obra } from "@/lib/obras";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";

export const metadata = { title: "Obras · ECO" };

export default async function PaginaObras() {
  await requerirTitular();
  const supabase = await crearClienteServidor();
  // Sin filtro por creador: la RLS ("creador ve sus obras") ya devuelve solo las suyas.
  const { data, error } = await supabase
    .from("obras")
    .select(COLUMNAS_OBRAS)
    .order("creado_en", { ascending: false })
    .returns<Obra[]>();

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Obras</h1>
          <p className="text-zinc-600">Decide cómo puede usar cada obra una IA: libre, de pago o prohibida.</p>
        </div>
        <Link href="/panel/obras/nueva" className="rounded-md bg-emerald-700 px-4 py-2 font-medium text-white hover:bg-emerald-800">
          Registrar obra
        </Link>
      </div>

      {error && <Aviso tipo="error">No pudimos cargar tus obras. Recarga la página.</Aviso>}

      {data && data.length === 0 && (
        <Aviso tipo="info">
          Todavía no tienes obras. Registra una o conecta tu feed RSS en <Link href="/panel/perfil" className="underline">Perfil</Link>.
        </Aviso>
      )}

      {data && data.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
              <tr>
                <th className="px-4 py-2 font-medium">Título</th>
                <th className="px-4 py-2 font-medium">Regla</th>
                <th className="px-4 py-2 text-right font-medium">Precio por consulta</th>
                <th className="px-4 py-2 font-medium">Estado</th>
                <th className="px-4 py-2 font-medium">Registrada</th>
              </tr>
            </thead>
            <tbody>
              {data.map((obra) => (
                <tr key={obra.id} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-2">
                    <Link href={`/panel/obras/${obra.id}`} className="font-medium text-emerald-800 hover:underline">
                      {obra.titulo}
                    </Link>
                  </td>
                  <td className="px-4 py-2"><InsigniaRegla regla={obra.regla} /></td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {obra.regla === "de_pago" ? formatearDinero(obra.precio_por_consulta) : "—"}
                  </td>
                  <td className="px-4 py-2"><InsigniaEstado estado={obra.estado} /></td>
                  <td className="px-4 py-2 text-zinc-600">{formatearFecha(obra.sellado_en)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
