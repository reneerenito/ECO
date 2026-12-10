import Link from "next/link";
import { notFound } from "next/navigation";
import { Aviso } from "@/components/campo";
import { InsigniaEstado, InsigniaRegla } from "@/components/insignias";
import { COLUMNAS_OBRAS } from "@/lib/columnas";
import { formatearFechaHora } from "@/lib/formato";
import { accionDeEstado, esUuid, MINUTOS_ATASCADA, obraAtascada, obraEditable, type Obra } from "@/lib/obras";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { BotonEstado, FormularioObra } from "./formulario";

export const metadata = { title: "Obra · ECO" };

const ORIGEN: Record<string, string> = { subida: "Subida desde el panel", rss: "Feed RSS", enlace: "URL" };

export default async function PaginaObra({ params, searchParams }: PageProps<"/panel/obras/[id]">) {
  await requerirTitular();
  const { id } = await params;
  // ?nueva=1 lo pone el formulario de alta cuando /obras dejó embeddings calculándose en segundo plano.
  const recienRegistrada = (await searchParams).nueva === "1";
  if (!esUuid(id)) notFound();

  const supabase = await crearClienteServidor();
  // La RLS devuelve la obra solo si es del creador; una obra ajena se ve igual que una inexistente.
  const { data: obra } = await supabase.from("obras").select(COLUMNAS_OBRAS).eq("id", id).maybeSingle<Obra>();
  if (!obra) notFound();

  const accion = accionDeEstado(obra.estado);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/panel/obras" className="text-sm text-emerald-800 hover:underline">← Obras</Link>
        <h1 className="text-2xl font-bold">{obra.titulo}</h1>
        <div className="flex flex-wrap gap-2">
          <InsigniaRegla regla={obra.regla} />
          <InsigniaEstado estado={obra.estado} />
        </div>
      </div>

      {obra.estado === "retirada" && (
        <Aviso tipo="info">Esta obra está retirada: ninguna IA puede consultarla. Tu historial de consultas e ingresos se conserva.</Aviso>
      )}
      {recienRegistrada && obra.estado === "lista" && (
        <Aviso tipo="exito">
          Obra registrada. Las IAs podrán encontrarla en 1 o 2 minutos, cuando ECO termine de indexarla.
        </Aviso>
      )}
      {obra.estado === "error" && (
        <Aviso tipo="error">
          <p>No se pudo procesar esta obra, así que no se puede consultar, editar ni publicar.</p>
          {obra.error && <p className="mt-1">Motivo: {obra.error}</p>}
          <p className="mt-1">Puedes volver a subirla desde «Nueva obra»: ECO reemplaza este registro.</p>
        </Aviso>
      )}
      {obra.estado === "procesando" &&
        (obraAtascada(obra.estado, obra.creado_en) ? (
          <Aviso tipo="error">
            Esta obra lleva más de {MINUTOS_ATASCADA} minutos en «Procesando» y no va a terminar sola. Vuelve a subirla
            desde «Nueva obra»: ECO reemplazará este registro.
          </Aviso>
        ) : (
          <Aviso tipo="info">La obra se está procesando. Recarga la página en unos segundos.</Aviso>
        ))}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="rounded-lg border border-zinc-200 bg-white p-5">
          <h2 className="mb-4 font-semibold">Regla de uso y datos</h2>
          <FormularioObra obra={obra} editable={obraEditable(obra.estado)} />
        </div>

        <aside className="flex flex-col gap-4">
          <div className="rounded-lg border border-zinc-200 bg-white p-5 text-sm">
            <h2 className="mb-3 font-semibold">Prueba de autoría</h2>
            <dl className="flex flex-col gap-2">
              <div>
                <dt className="text-zinc-500">Sellada en ECO</dt>
                <dd>{formatearFechaHora(obra.sellado_en)}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Huella SHA-256 del original</dt>
                <dd className="break-all font-mono text-xs">{obra.hash_sha256}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Origen</dt>
                <dd>
                  {ORIGEN[obra.origen] ?? obra.origen}
                  {obra.url_origen && (
                    <>
                      {" · "}
                      <a href={obra.url_origen} target="_blank" rel="noopener noreferrer" className="text-emerald-800 underline">
                        ver original
                      </a>
                    </>
                  )}
                </dd>
              </div>
              {obra.publicado_en && (
                <div>
                  <dt className="text-zinc-500">Publicada originalmente</dt>
                  <dd>{formatearFechaHora(obra.publicado_en)}</dd>
                </div>
              )}
              <div>
                <dt className="text-zinc-500">Fragmentos consultables</dt>
                <dd>{obra.num_fragmentos}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-zinc-500">
              La huella y la fecha de sellado demuestran que este archivo existía en ECO a esa hora. No cambian al editar la regla.
            </p>
          </div>

          {accion && (
            <div className="rounded-lg border border-zinc-200 bg-white p-5 text-sm">
              <h2 className="mb-2 font-semibold">Disponibilidad</h2>
              <p className="mb-3 text-zinc-600">
                {accion.nueva === "retirada"
                  ? "Retirar la obra la quita de todas las consultas. Puedes volver a publicarla cuando quieras."
                  : "Al volver a publicarla, las IA podrán consultarla otra vez según su regla."}
              </p>
              <BotonEstado id={obra.id} nueva={accion.nueva} etiqueta={accion.etiqueta} />
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
