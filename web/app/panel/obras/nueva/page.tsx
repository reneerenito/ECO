import Link from "next/link";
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
    <section className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/panel/obras" className="text-sm text-emerald-800 hover:underline">← Obras</Link>
        <h1 className="text-2xl font-bold">Registrar obra</h1>
        <p className="text-zinc-600">
          ECO guarda tu original, calcula su huella (SHA-256) y la sella con la fecha y hora de registro. Esa es tu prueba de
          autoría.
        </p>
      </div>
      <FormularioNuevaObra
        reglaPorDefecto={perfil?.regla_por_defecto ?? "de_pago"}
        precioPorDefecto={perfil ? String(Number(perfil.precio_por_defecto)) : "0.02"}
      />
    </section>
  );
}
