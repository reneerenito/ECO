import { mensajeErrorUrl } from "@/lib/errores";
import { rutaSegura } from "@/lib/rutas";
import { FormularioIngreso } from "./formulario";

export const metadata = { title: "Iniciar sesión · ECO" };

export default async function PaginaIngresar({ searchParams }: PageProps<"/ingresar">) {
  const parametros = await searchParams;
  const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-2xl font-bold">Iniciar sesión</h1>
      <FormularioIngreso next={rutaSegura(texto(parametros.next))} aviso={mensajeErrorUrl(texto(parametros.error))} />
    </main>
  );
}
