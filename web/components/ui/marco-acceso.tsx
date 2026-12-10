// Marco de las pantallas de acceso (ingresar, registro): a la izquierda la marca de ECO, a la derecha
// el formulario. En móvil solo se ve el formulario, con el logotipo arriba. Solo presentación.
import Link from "next/link";
import { CampoEco } from "./campo-eco";
import { Logotipo } from "./ondas";
import { TituloRevelado } from "./titulo-revelado";

const PUNTOS = [
  "Sellas cada obra con su huella y la fecha de registro.",
  "Decides si una IA puede usarla: libre, de pago o prohibida.",
  "Cobras cada vez que una IA, agente o app la consulta.",
];

export function MarcoAcceso({
  titulo,
  descripcion,
  children,
}: {
  titulo: string;
  descripcion?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-tinta p-10 text-white lg:flex xl:p-14">
        {/* El eco sale desde abajo a la derecha y cruza el panel (decorativo). */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-70">
          <CampoEco color="#5fc7a5" origenX={0.82} origenY={0.78} />
        </div>
        <Link href="/" aria-label="ECO, ir al inicio" className="relative w-fit rounded-control focus-visible:outline-sello-claro">
          <Logotipo claro />
        </Link>
        <div className="relative flex max-w-md flex-col gap-8">
          <TituloRevelado
            como="p"
            texto="El medidor independiente de la IA"
            className="text-4xl font-semibold leading-tight tracking-tight"
          />
          <ul className="entrada-suave flex flex-col gap-3 text-tinta-suave">
            {PUNTOS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-tinta-suave">Tus obras, tus reglas.</p>
      </aside>

      <main className="flex flex-col justify-center px-6 py-12 sm:px-10">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
          <Link href="/" aria-label="ECO, ir al inicio" className="w-fit rounded-control lg:hidden">
            <Logotipo />
          </Link>
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">{titulo}</h1>
            {descripcion && <p className="text-sm text-apagado">{descripcion}</p>}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
