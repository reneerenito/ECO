// Página inexistente fuera del panel (o una dirección mal escrita).
import Link from "next/link";
import { claseBoton } from "@/components/ui/boton";
import { Logotipo } from "@/components/ui/ondas";

export const metadata = { title: "Página no encontrada · ECO" };

export default function NoEncontrado() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-16">
      <Logotipo />
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Esta página no existe</h1>
        <p className="text-apagado">Revisa la dirección o vuelve a tu panel.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href="/panel" className={claseBoton("principal")}>
          Ir a mi panel
        </Link>
        <Link href="/" className={claseBoton("secundario")}>
          Inicio
        </Link>
      </div>
    </main>
  );
}
