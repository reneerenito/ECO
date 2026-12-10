import Link from "next/link";
import { Aviso } from "@/components/campo";
import { Paginacion } from "@/components/paginacion";
import { COLUMNAS_CONSULTAS } from "@/lib/columnas";
import {
  describirConsulta, leerFiltros, rangoPagina, RESULTADOS, totalPaginas, urlConsultas, type FilaConsulta,
} from "@/lib/consultas";
import { formatearDinero, formatearFechaHora } from "@/lib/formato";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";

export const metadata = { title: "Consultas · ECO" };

const ETIQUETA_FILTRO: Record<string, string> = {
  cobradas: "Cobradas",
  respondida: "Respondidas (cobradas y libres)",
  pago_requerido: "Pago requerido (no pagaron)",
  prohibida: "Bloqueadas",
  error: "Con error",
};

const COLOR = {
  Cobrada: "bg-emerald-100 text-emerald-900",
  Libre: "bg-sky-100 text-sky-900",
  "Pago requerido": "bg-amber-100 text-amber-900",
  Bloqueada: "bg-red-100 text-red-900",
  Error: "bg-zinc-200 text-zinc-700",
} as Record<string, string>;

export default async function PaginaConsultas({ searchParams }: PageProps<"/panel/consultas">) {
  await requerirTitular();
  const filtros = leerFiltros(await searchParams);
  const supabase = await crearClienteServidor();

  // La RLS ("creador ve consultas de sus obras") limita a las consultas de SUS obras.
  let consulta = supabase
    .from("consultas")
    .select(COLUMNAS_CONSULTAS, { count: "exact" })
    .order("creado_en", { ascending: false })
    .order("id", { ascending: false });
  if (filtros.obra) consulta = consulta.eq("obra_id", filtros.obra);
  if (filtros.resultado === "cobradas") consulta = consulta.eq("resultado", "respondida").eq("pagada", true);
  else if (filtros.resultado) consulta = consulta.eq("resultado", filtros.resultado);

  const [desde, hasta] = rangoPagina(filtros.pagina);
  const [{ data, count, error }, { data: obras }] = await Promise.all([
    consulta.range(desde, hasta).returns<FilaConsulta[]>(),
    supabase.from("obras").select("id, titulo").order("titulo"),
  ]);

  const total = count ?? 0;
  const paginas = totalPaginas(total);
  const fueraDeRango = error?.code === "PGRST103"; // pidió una página que ya no existe

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Consultas</h1>
        <p className="text-zinc-600">
          Cada fila es una obra tuya que una IA, agente o app usó al responder. Por privacidad no mostramos la pregunta ni
          quién consultó.
        </p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm">
        <label className="flex flex-col gap-1">
          <span className="font-medium">Obra</span>
          <select name="obra" defaultValue={filtros.obra ?? ""} className="rounded-md border border-zinc-300 px-2 py-1.5">
            <option value="">Todas</option>
            {(obras ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.titulo}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Resultado</span>
          <select name="resultado" defaultValue={filtros.resultado ?? ""} className="rounded-md border border-zinc-300 px-2 py-1.5">
            <option value="">Todos</option>
            {["cobradas", ...RESULTADOS].map((r) => (
              <option key={r} value={r}>{ETIQUETA_FILTRO[r]}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="rounded-md bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800">Filtrar</button>
        {(filtros.obra || filtros.resultado) && <Link href="/panel/consultas" className="py-1.5 underline">Quitar filtros</Link>}
      </form>

      {error && !fueraDeRango && <Aviso tipo="error">No pudimos cargar las consultas. Recarga la página.</Aviso>}
      {fueraDeRango && (
        <Aviso tipo="info">
          Esa página ya no existe. <Link href={urlConsultas(filtros, { pagina: 1 })} className="underline">Volver a la primera</Link>.
        </Aviso>
      )}
      {data && data.length === 0 && <Aviso tipo="info">No hay consultas con estos filtros todavía.</Aviso>}

      {data && data.length > 0 && (
        <>
          <p className="text-sm text-zinc-600">{total} {total === 1 ? "consulta" : "consultas"}</p>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Fecha</th>
                  <th className="px-4 py-2 font-medium">Obra</th>
                  <th className="px-4 py-2 font-medium">Resultado</th>
                  <th className="px-4 py-2 text-right font-medium">Cobrado</th>
                </tr>
              </thead>
              <tbody>
                {data.map((c) => {
                  const d = describirConsulta(c);
                  return (
                    <tr key={c.id} className="border-b border-zinc-100 last:border-0">
                      <td className="whitespace-nowrap px-4 py-2 text-zinc-600">{formatearFechaHora(c.creado_en)}</td>
                      <td className="px-4 py-2">
                        {c.obra_id && c.obras ? (
                          <Link href={`/panel/obras/${c.obra_id}`} className="text-emerald-800 hover:underline">{c.obras.titulo}</Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COLOR[d.etiqueta]}`}>{d.etiqueta}</span>
                        <span className="ml-2 text-xs text-zinc-500">{d.detalle}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                        {d.cobrada ? (
                          formatearDinero(c.costo)
                        ) : c.resultado === "pago_requerido" ? (
                          <span className="text-zinc-500" title="Precio que se pidió y no se pagó">
                            <s>{formatearDinero(c.costo)}</s>
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacion pagina={filtros.pagina} total={paginas} url={(p) => urlConsultas(filtros, { pagina: p })} />
        </>
      )}
    </section>
  );
}
