import { Aviso } from "@/components/campo";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { COLUMNAS_PERFIL } from "@/lib/columnas";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { FormularioPerfil, type Perfil } from "./formulario";

export const metadata = { title: "Perfil · ECO" };

export default async function PaginaPerfil() {
  const titular = await requerirTitular();
  const supabase = await crearClienteServidor();
  const { data: perfil } = await supabase.from("creadores").select(COLUMNAS_PERFIL).eq("id", titular.id).maybeSingle<Perfil>();

  return (
    <section className="flex max-w-4xl flex-col gap-8">
      <EncabezadoPagina titulo="Perfil" descripcion="Tu firma como creador y las reglas que tendrán tus obras nuevas." />
      {perfil ? <FormularioPerfil perfil={perfil} /> : <Aviso tipo="error">No pudimos cargar tu perfil. Recarga la página.</Aviso>}
    </section>
  );
}
