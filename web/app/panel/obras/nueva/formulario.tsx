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

const ETIQUETA_MODO: Record<ModoIngesta, string> = { archivo: "Subir archivo", texto: "Pegar texto", url: "Desde una URL" };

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
    <form onSubmit={alEnviar} className="flex flex-col gap-5 rounded-lg border border-zinc-200 bg-white p-5" noValidate>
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

      <div role="tablist" aria-label="Cómo registrar la obra" className="flex flex-wrap gap-2">
        {MODOS.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={modo === m}
            onClick={() => setModo(m)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${modo === m ? "bg-emerald-700 text-white" : "border border-zinc-300 hover:bg-zinc-100"}`}
          >
            {ETIQUETA_MODO[m]}
          </button>
        ))}
      </div>

      {modo === "archivo" && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Archivo (máximo 20 MB)</span>
          <input
            name="archivo"
            type="file"
            accept=".pdf,.docx,.md,.txt,.html,.htm,audio/*,video/*,image/*"
            className={CLASE_ENTRADA}
            aria-invalid={Boolean(errores.archivo)}
          />
          <span className="text-zinc-500">PDF, Word, Markdown, texto o HTML. Audio, video e imagen se registran con huella, pero aún no se consultan.</span>
          <MensajeCampo id="archivo-error" error={errores.archivo} />
        </label>
      )}
      {modo === "texto" && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Texto de la obra</span>
          <textarea name="contenido" rows={10} className={CLASE_ENTRADA} aria-invalid={Boolean(errores.contenido)} />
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
      <SelectorRegla reglaInicial={reglaPorDefecto} precioInicial={precioPorDefecto} errorRegla={errores.regla} errorPrecio={errores.precio} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo nombre="tema" etiqueta="Tema (opcional)" requerido={false} />
        <Campo nombre="idioma" etiqueta="Idioma" valorInicial="es" ayuda="Código como es, en o pt-BR." />
      </div>

      <button type="submit" disabled={enviando} className={`${CLASE_BOTON} self-start`}>
        {enviando ? "Registrando… (puede tardar unos segundos)" : "Registrar obra"}
      </button>
    </form>
  );
}
