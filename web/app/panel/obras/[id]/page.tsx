import { notFound } from "next/navigation";
import { Aviso } from "@/components/campo";
import { InsigniaEstado, InsigniaRegla } from "@/components/insignias";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { Panel } from "@/components/ui/panel";
import { COLUMNAS_OBRAS } from "@/lib/columnas";
import { formatearFechaHora } from "@/lib/formato";
import { accionDeEstado, esUuid, MINUTOS_ATASCADA, obraAtascada, obraEditable, type Obra } from "@/lib/obras";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { ORIGEN } from "../etiquetas";
import { BotonEstado, FormularioObra } from "./formulario";

export const metadata = { title: "Obra · ECO" };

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
    <section className="flex flex-col gap-8">
      <EncabezadoPagina
        volver={{ href: "/panel/obras", etiqueta: "Obras" }}
        titulo={obra.titulo}
        extra={
          <div className="flex flex-wrap gap-2">
            <InsigniaRegla regla={obra.regla} />
            <InsigniaEstado estado={obra.estado} />
          </div>
        }
      />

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

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel titulo="Regla de uso y datos">
          <FormularioObra obra={obra} editable={obraEditable(obra.estado)} />
        </Panel>

        <aside className="flex flex-col gap-4">
          {/* Prueba de autoría: se presenta como un sello (borde en el color de ECO). */}
          <section className="rounded-panel border border-sello/30 bg-superficie text-sm">
            <div className="border-b border-sello/20 px-5 py-3">
              <h2 className="font-semibold">Prueba de autoría</h2>
            </div>
            <dl className="flex flex-col gap-3.5 px-5 py-4">
              <div className="flex flex-col gap-0.5">
                <dt className="text-apagado">Sellada en ECO</dt>
                <dd className="font-medium">{formatearFechaHora(obra.sellado_en)}</dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="text-apagado">Huella SHA-256 del original</dt>
                <dd className="break-all rounded-control bg-papel px-2.5 py-2 font-mono text-xs leading-relaxed text-tinta">
                  {obra.hash_sha256}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-apagado">Origen</dt>
                <dd>
                  {ORIGEN[obra.origen] ?? obra.origen}
                  {obra.url_origen && (
                    <>
                      {" · "}
                      <a
                        href={obra.url_origen}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-sello underline underline-offset-2 hover:text-sello-hondo"
                      >
                        ver original
                      </a>
                    </>
                  )}
                </dd>
              </div>
              {obra.publicado_en && (
                <div className="flex flex-col gap-0.5">
                  <dt className="text-apagado">Publicada originalmente</dt>
                  <dd>{formatearFechaHora(obra.publicado_en)}</dd>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <dt className="text-apagado">Fragmentos consultables</dt>
                <dd className="tabular-nums">{obra.num_fragmentos}</dd>
              </div>
            </dl>
            <p className="border-t border-sello/20 px-5 py-3 text-xs text-apagado">
              La huella y la fecha de sellado demuestran que este archivo existía en ECO a esa hora. No cambian al editar la regla.
            </p>
          </section>

          {accion && (
            <Panel como="section" titulo="Disponibilidad" className="text-sm">
              <p className="mb-4 text-apagado">
                {accion.nueva === "retirada"
                  ? "Retirar la obra la quita de todas las consultas. Puedes volver a publicarla cuando quieras."
                  : "Al volver a publicarla, las IA podrán consultarla otra vez según su regla."}
              </p>
              <BotonEstado id={obra.id} nueva={accion.nueva} etiqueta={accion.etiqueta} />
            </Panel>
          )}
        </aside>
      </div>
    </section>
  );
}
