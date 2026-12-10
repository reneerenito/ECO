// Layout de todo /panel. Segunda barrera de seguridad (la primera es proxy.ts): vuelve a comprobar
// la sesión en el servidor y obtiene al titular con su JWT y la RLS.
// El aspecto (barra lateral, menú móvil) vive en ./marco.tsx; aquí solo se decide qué mostrar.
import { Aviso } from "@/components/campo";
import { requerirSesion } from "@/lib/titular";
import { MarcoPanel } from "./marco";

export default async function LayoutPanel({ children }: LayoutProps<"/panel">) {
  const resultado = await requerirSesion();

  return (
    <MarcoPanel
      nombre={resultado.estado === "ok" ? resultado.titular.nombre : (resultado.email ?? "Cuenta sin perfil")}
      conNavegacion={resultado.estado === "ok"}
    >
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
    </MarcoPanel>
  );
}
