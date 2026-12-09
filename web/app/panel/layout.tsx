// Layout de todo /panel. Segunda barrera de seguridad (la primera es proxy.ts): vuelve a comprobar
// la sesión en el servidor y obtiene al titular con su JWT y la RLS.
import { salir } from "@/app/auth/acciones";
import { Aviso } from "@/components/campo";
import { requerirSesion } from "@/lib/titular";
import { Navegacion } from "./navegacion";

export default async function LayoutPanel({ children }: LayoutProps<"/panel">) {
  const resultado = await requerirSesion();

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            <span className="font-bold text-emerald-800">ECO</span>
            <span className="text-sm text-zinc-600">
              {resultado.estado === "ok" ? resultado.titular.nombre : (resultado.email ?? "Cuenta sin perfil")}
            </span>
          </div>
          <form action={salir}>
            <button type="submit" className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100">
              Cerrar sesión
            </button>
          </form>
        </div>
        {resultado.estado === "ok" && (
          <div className="mx-auto w-full max-w-5xl px-6 pb-3">
            <Navegacion />
          </div>
        )}
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        {resultado.estado === "ok" ? (
          children
        ) : (
          <Aviso tipo="info">
            <p className="font-medium">Tu cuenta todavía no tiene un perfil de creador.</p>
            <p>
              Normalmente se crea solo al confirmar el correo. Cierra sesión y vuelve a entrar; si sigue igual, avisa al
              equipo de ECO.
            </p>
          </Aviso>
        )}
      </main>
    </div>
  );
}
