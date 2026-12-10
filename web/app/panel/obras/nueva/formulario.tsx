"use client";
// El navegador sube la obra DIRECTO a la Edge Function /obras (P1) con el JWT del creador:
//  * los archivos (hasta 20 MB) no pasan por el servidor de Next, cuyas Server Actions aceptan 1 MB;
//  * /obras toma el creador de la sesión, calcula hash y sello y fragmenta. El panel nunca escribe
//    directamente en `obras` (la RLS no le deja insertar).
import { FunctionsHttpError } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Aviso, CLASE_BOTON, CLASE_ENTRADA, Campo, MensajeCampo } from "@/components/campo";
import { SelectorRegla } from "@/components/selector-regla";
import { interpretarFalloIngesta, type FalloIngesta } from "@/lib/errores-bd";
import { MODOS, prepararIngesta, type EntradaIngesta, type ModoIngesta } from "@/lib/ingesta";
import { crearClienteNavegador } from "@/lib/supabase/cliente";
import { IconoArchivo, IconoEnlace, IconoTexto } from "@/components/ui/iconos";

const ETIQUETA_MODO: Record<ModoIngesta, string> = { archivo: "Subir archivo", texto: "Pegar texto", url: "Desde una URL" };
const ICONO_MODO = { archivo: IconoArchivo, texto: IconoTexto, url: IconoEnlace } as const;

export function FormularioNuevaObra({ reglaPorDefecto, precioPorDefecto }: { reglaPorDefecto: string; precioPorDefecto: string }) {
  const router = useRouter();
  const [modo, setModo] = useState<ModoIngesta>("archivo");
  const [errores, setErrores] = useState<Partial<Record<keyof EntradaIngesta, string>>>({});
  const [error, setError] = useState<FalloIngesta | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setError(null);
    const datos = new FormData(evento.currentTarget);
    const texto = (k: string) => (typeof datos.get(k) === "string" ? (datos.get(k) as string) : "");
    const archivo = datos.get("archivo");
    const archivoValido = archivo instanceof File && archivo.size > 0 ? archivo : null;

    const preparado = prepararIngesta({
      modo,
      titulo: texto("titulo"),
      regla: texto("regla"),
      precio: texto("precio"),
      tema: texto("tema"),
      idioma: texto("idioma"),
      contenido: texto("contenido"),
      url: texto("url"),
      archivo: archivoValido,
    });
    if (!preparado.ok) {
      setErrores(preparado.errores);
      return;
    }
    setErrores({});
    setEnviando(true);

    let cuerpo: FormData | Record<string, string | number>;
    if (preparado.peticion.tipo === "multipart") {
      cuerpo = new FormData();
      for (const [k, v] of Object.entries(preparado.peticion.campos)) cuerpo.set(k, v);
      cuerpo.set("archivo", archivoValido as File);
    } else {
      cuerpo = preparado.peticion.cuerpo;
    }

    try {
      const supabase = crearClienteNavegador();
      const { data, error: errorFuncion } = await supabase.functions.invoke<{ obra?: { id: string }; fragmentos_sin_embedding?: number }>("obras", {
        method: "POST",
        body: cuerpo,
      });
      if (errorFuncion) {
        // FunctionsHttpError trae la respuesta HTTP: su código y, si es de /obras, su JSON de error.
        let status: number | null = null;
        let cuerpo = null;
        if (errorFuncion instanceof FunctionsHttpError) {
          status = errorFuncion.context.status;
          cuerpo = await errorFuncion.context.json().catch(() => null);
        }
        setError(interpretarFalloIngesta(status, cuerpo));
        return;
      }
      const id = data?.obra?.id;
      // Con fragmentos pendientes de embedding, /consulta tarda 1-2 min en encontrarla: la ficha lo avisa.
      const indexando = (data?.fragmentos_sin_embedding ?? 0) > 0;
      router.push(id ? `/panel/obras/${id}${indexando ? "?nueva=1" : ""}` : "/panel/obras");
      router.refresh();
    } catch {
      setError(interpretarFalloIngesta(null, null));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={alEnviar} className="flex flex-col gap-8 rounded-panel border border-linea bg-superficie p-5 sm:p-7" noValidate>
      {error && (
        <Aviso tipo="error">
          <p>{error.mensaje}</p>
          {error.obraId && (
            <Link href={`/panel/obras/${error.obraId}`} className="font-medium underline">
              Ver la obra
            </Link>
          )}
          {error.revisarObras && (
            <Link href="/panel/obras" className="font-medium underline">
              Revisar mis obras
            </Link>
          )}
        </Aviso>
      )}

      <div className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">La obra</h2>
        <div
          role="tablist"
          aria-label="Cómo registrar la obra"
          className="grid grid-cols-3 gap-1 rounded-control border border-linea bg-papel p-1 sm:inline-grid sm:w-fit"
        >
          {MODOS.map((m) => {
            const Icono = ICONO_MODO[m];
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={modo === m}
                onClick={() => setModo(m)}
                className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-[4px] px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
                  modo === m ? "bg-superficie text-tinta shadow-[0_1px_2px_rgb(20_32_29/0.08)] ring-1 ring-linea" : "text-apagado hover:text-tinta"
                }`}
              >
                <Icono className="hidden size-4 sm:block" />
                {ETIQUETA_MODO[m]}
              </button>
            );
          })}
        </div>

        {modo === "archivo" && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Archivo (máximo 20 MB)</span>
            <span className="flex flex-col gap-3 rounded-panel border border-dashed border-linea bg-papel/60 p-5 transition-colors has-[:focus-visible]:border-sello has-[:focus-visible]:bg-sello/[0.03] has-[[aria-invalid=true]]:border-peligro">
              <span className="flex items-center gap-3 text-apagado">
                <IconoArchivo className="size-6 shrink-0 text-sello" />
                <span>PDF, Word, Markdown, texto o HTML. Audio, video e imagen se registran con huella, pero aún no se consultan.</span>
              </span>
              <input
                name="archivo"
                type="file"
                accept=".pdf,.docx,.md,.txt,.html,.htm,audio/*,video/*,image/*"
                className="w-full text-sm text-tinta file:mr-3 file:cursor-pointer file:rounded-control file:border file:border-linea file:bg-superficie file:px-3 file:py-2 file:text-sm file:font-medium file:text-tinta hover:file:bg-papel focus-visible:outline-none"
                aria-invalid={Boolean(errores.archivo)}
                aria-describedby={errores.archivo ? "archivo-error" : undefined}
              />
            </span>
            <MensajeCampo id="archivo-error" error={errores.archivo} />
          </label>
        )}
        {modo === "texto" && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Texto de la obra</span>
            <textarea
              name="contenido"
              rows={10}
              className={`${CLASE_ENTRADA} leading-relaxed`}
              aria-invalid={Boolean(errores.contenido)}
              aria-describedby={errores.contenido ? "contenido-error" : undefined}
            />
            <MensajeCampo id="contenido-error" error={errores.contenido} />
          </label>
        )}
        {modo === "url" && (
          <Campo nombre="url" etiqueta="URL pública de la obra" inputMode="url" error={errores.url} ayuda="Usa la URL de un artículo público, como una entrada de tu blog. ECO descarga el HTML sin ejecutar JavaScript: con redes sociales o plataformas de video (YouTube, Facebook, Twitch) se guarda la pantalla de inicio de sesión o el menú, no tu obra." />
        )}

        <Campo
          nombre="titulo"
          etiqueta={modo === "archivo" ? "Título (opcional: si lo dejas vacío se usa el nombre del archivo)" : "Título"}
          requerido={modo !== "archivo"}
          error={errores.titulo}
        />
      </div>

      <div className="flex flex-col gap-4 border-t border-linea pt-7">
        <SelectorRegla reglaInicial={reglaPorDefecto} precioInicial={precioPorDefecto} errorRegla={errores.regla} errorPrecio={errores.precio} />
      </div>

      <div className="grid gap-4 border-t border-linea pt-7 sm:grid-cols-2">
        <Campo nombre="tema" etiqueta="Tema (opcional)" requerido={false} />
        <Campo nombre="idioma" etiqueta="Idioma" valorInicial="es" ayuda="Código como es, en o pt-BR." />
      </div>

      <div className="flex flex-col gap-2 border-t border-linea pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-apagado">ECO calcula la huella y la sella con la fecha y hora de registro.</p>
        <button type="submit" disabled={enviando} className={`${CLASE_BOTON} self-start sm:self-auto`}>
          {enviando ? "Registrando… (puede tardar unos segundos)" : "Registrar obra"}
        </button>
      </div>
    </form>
  );
}
