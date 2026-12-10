import { MarcoAcceso } from "@/components/ui/marco-acceso";
import { mensajeErrorUrl } from "@/lib/errores";
import { rutaSegura } from "@/lib/rutas";
import { FormularioIngreso } from "./formulario";

export const metadata = { title: "Iniciar sesión · ECO" };

export default async function PaginaIngresar({ searchParams }: PageProps<"/ingresar">) {
  const parametros = await searchParams;
  const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  return (
    <MarcoAcceso titulo="Iniciar sesión" descripcion="Entra a tu panel de creador.">
      <FormularioIngreso next={rutaSegura(texto(parametros.next))} aviso={mensajeErrorUrl(texto(parametros.error))} />
    </MarcoAcceso>
  );
}
