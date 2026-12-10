import Link from "next/link";
import { claseBoton } from "@/components/ui/boton";
import { FondoSemaforo } from "@/components/ui/fondo-semaforo";
import { HuellaAnimada } from "@/components/ui/huella-animada";
import { Logotipo } from "@/components/ui/ondas";
import { TituloRevelado } from "@/components/ui/titulo-revelado";
import { obtenerTitular } from "@/lib/titular";

const PASOS = [
  { titulo: "Registra", texto: "ECO guarda tu original, calcula su huella y la sella con la fecha: tu prueba de autoría." },
  { titulo: "Decide", texto: "Cada obra es libre, de pago o prohibida para las IA. Puedes cambiarlo cuando quieras." },
  { titulo: "Cobra", texto: "Cada consulta de pago suma a tu ingreso del mes, con la comisión de ECO a la vista." },
];

/**
 * ¿Hay sesión abierta? Solo decide qué botones mostrar (no protege nada: eso lo hacen proxy.ts y el
 * layout del panel). Usa la misma función que el panel; si la lectura falla, la portada no se rompe y
 * muestra los botones de quien no ha entrado.
 */
async function leerSesion(): Promise<{ activa: false } | { activa: true; nombre: string | null }> {
  try {
    const resultado = await obtenerTitular();
    if (resultado.estado === "sin_sesion") return { activa: false };
    return { activa: true, nombre: resultado.estado === "ok" ? resultado.titular.nombre : null };
  } catch {
    return { activa: false };
  }
}

export default async function Inicio() {
  const sesion = await leerSesion();
  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {/* Fondo: el semáforo (luces de las tres reglas) y líneas guía tenues. Decorativo. */}
      <FondoSemaforo />
      <div aria-hidden="true" className="lineas-guia pointer-events-none absolute inset-0" />

      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-5">
        <Logotipo />
        {sesion.activa ? (
          <Link href="/panel" className={claseBoton("secundario", "chico")}>
            Ir a mi panel
          </Link>
        ) : (
          <Link href="/ingresar" className={claseBoton("fantasma", "chico")}>
            Iniciar sesión
          </Link>
        )}
      </header>

      <main className="relative mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-14 px-6 py-16">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div className="flex max-w-2xl flex-col gap-6">
            <TituloRevelado
              texto="El medidor independiente de la IA"
              className="text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl"
            />
            <p className="entrada-suave text-lg text-apagado">
              Registra tus obras, decide si son libres, de pago o prohibidas, y cobra cuando una IA, agente o app las
              consulta.
            </p>
            {sesion.activa ? (
              <div className="entrada-suave flex flex-col gap-3">
                {sesion.nombre && <p className="text-sm text-apagado">Ya entraste como {sesion.nombre}.</p>}
                <div className="flex flex-wrap gap-3">
                  <Link href="/panel" className={claseBoton("principal")}>
                    Ir a mi panel
                  </Link>
                  <Link href="/panel/obras/nueva" className={claseBoton("secundario")}>
                    Registrar obra
                  </Link>
                </div>
              </div>
            ) : (
              <div className="entrada-suave flex flex-wrap gap-3">
                <Link href="/registro" className={claseBoton("principal")}>
                  Crear cuenta
                </Link>
                <Link href="/ingresar" className={claseBoton("secundario")}>
                  Iniciar sesión
                </Link>
              </div>
            )}
          </div>

          {/* La huella: así sella ECO cada obra (demostración). */}
          <HuellaAnimada className="entrada-suave w-full max-w-lg lg:justify-self-end" />
        </div>

        <ol className="entrada-suave grid gap-px overflow-hidden rounded-panel border border-linea bg-linea sm:grid-cols-3">
          {PASOS.map((p, i) => (
            <li key={p.titulo} className="flex flex-col gap-2 bg-superficie p-6">
              <span className="text-sm font-medium tabular-nums text-sello">Paso {i + 1}</span>
              <p className="text-lg font-semibold">{p.titulo}</p>
              <p className="text-sm text-apagado">{p.texto}</p>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
