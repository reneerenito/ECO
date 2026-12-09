import { Aviso } from "@/components/campo";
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
    <section className="flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Perfil</h1>
        <p className="text-zinc-600">Tu firma como creador y las reglas que tendrán tus obras nuevas.</p>
      </div>
      {perfil ? <FormularioPerfil perfil={perfil} /> : <Aviso tipo="error">No pudimos cargar tu perfil. Recarga la página.</Aviso>}
    </section>
  );
}
