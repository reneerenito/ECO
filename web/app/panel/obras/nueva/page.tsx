import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { COLUMNAS_PERFIL } from "@/lib/columnas";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { FormularioNuevaObra } from "./formulario";

export const metadata = { title: "Registrar obra · ECO" };

export default async function PaginaNuevaObra() {
  const titular = await requerirTitular();
  const supabase = await crearClienteServidor();
  const { data: perfil } = await supabase
    .from("creadores")
    .select(COLUMNAS_PERFIL)
    .eq("id", titular.id)
    .maybeSingle<{ regla_por_defecto: string; precio_por_defecto: number | string }>();

  return (
    <section className="flex max-w-3xl flex-col gap-8">
      <EncabezadoPagina
        volver={{ href: "/panel/obras", etiqueta: "Obras" }}
        titulo="Registrar obra"
        descripcion="ECO guarda tu original, calcula su huella (SHA-256) y la sella con la fecha y hora de registro. Esa es tu prueba de autoría."
      />
      <FormularioNuevaObra
        reglaPorDefecto={perfil?.regla_por_defecto ?? "de_pago"}
        precioPorDefecto={perfil ? String(Number(perfil.precio_por_defecto)) : "0.02"}
      />
    </section>
  );
}
