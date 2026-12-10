import Link from "next/link";
import { Aviso } from "@/components/campo";
import { claseBoton } from "@/components/ui/boton";
import { IconoMas, IconoSiguiente } from "@/components/ui/iconos";
import { CampoEco } from "@/components/ui/campo-eco";
import { Ondas } from "@/components/ui/ondas";
import { TarjetaDato } from "@/components/ui/tarjeta-dato";
import { COLUMNAS_OBRAS, COLUMNAS_PAGOS } from "@/lib/columnas";
import { formatearDinero } from "@/lib/formato";
import { aUsd, claveMes, inicioMes, mesSiguiente, nombreMes, resumenMensual, type FilaPago } from "@/lib/ingresos";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { obtenerTitular } from "@/lib/titular";
import { ICONO_SECCION } from "./iconos-secciones";
import { consultasCobradas } from "./ingresos/datos";
import { SECCIONES } from "./secciones";

export const metadata = { title: "Panel · ECO" };

const DESCRIPCIONES: Record<string, string> = {
  "/panel/obras": "Tus obras registradas, su regla (libre, de pago o prohibida) y su precio.",
  "/panel/consultas": "Cada vez que una IA o app usó una de tus obras.",
  "/panel/ingresos": "Lo cobrado este mes, la comisión de ECO y tus liquidaciones.",
  "/panel/auditoria": "Tu consentimiento y el informe mensual de auditoría.",
  "/panel/perfil": "Tu nombre, tu feed RSS y las reglas por defecto de tus obras nuevas.",
};

export default async function Resumen() {
  // El layout ya comprobó la sesión; aquí solo se lee el nombre (la consulta no se repite: cache de React).
  const resultado = await obtenerTitular();
  const nombre = resultado.estado === "ok" ? resultado.titular.nombre : "";
  const cifras = await leerCifras();
  return (
    <section className="flex flex-col gap-10">
      {/* El único momento animado del panel: el eco aparece al entrar (se anula con «reducir movimiento»). */}
      <header className="relative flex flex-col gap-5 border-b border-linea pb-8 sm:flex-row sm:items-end sm:justify-between">
        {/* El eco de fondo, a la derecha del saludo (solo en pantallas anchas; decorativo). */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 right-0 hidden h-[calc(100%+2.5rem)] w-[460px] opacity-70 [mask-image:linear-gradient(to_right,transparent,black_35%)] lg:block"
        >
          <CampoEco origenX={0.72} origenY={0.55} periodo={2800} />
        </div>
        <div className="relative flex flex-col gap-4">
          <Ondas className="ondas-entrada h-10 w-auto self-start text-sello" />
          <div className="entrada-suave flex flex-col gap-1.5">
            <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-3xl">Hola, {nombre}</h1>
            <p className="text-apagado">Este es tu panel de creador en ECO.</p>
          </div>
        </div>
        <Link href="/panel/obras/nueva" className={`${claseBoton("principal")} entrada-suave relative self-start sm:self-auto`}>
          <IconoMas className="size-5" />
          Registrar obra
        </Link>
      </header>

      <section aria-labelledby="cifras-titulo" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="cifras-titulo" className="font-semibold">
            {cifras.ok ? nombreMes(cifras.mes) : "Este mes"}
          </h2>
          <Link href="/panel/ingresos" className="text-sm font-medium text-sello underline-offset-2 hover:underline">
            Ver ingresos
          </Link>
        </div>
        {cifras.ok ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <TarjetaDato titulo="Obras publicadas" valor={String(cifras.obrasPublicadas)} nota="Disponibles según la regla de cada una." />
            <TarjetaDato titulo="Consultas cobradas" valor={String(cifras.consultasCobradas)} nota="En lo que va del mes." />
            <TarjetaDato
              titulo="Tu ingreso"
              valor={formatearDinero(aUsd(cifras.neto))}
              nota={cifras.estimado ? `Estimado. Se liquida el ${cifras.diaLiquidacion}.` : "Liquidado."}
              destacado
            />
          </div>
        ) : (
          <Aviso tipo="error">No pudimos cargar tus cifras del mes. Recarga la página.</Aviso>
        )}
      </section>

      <nav aria-label="Ir a una sección">
        <ul className="flex flex-col overflow-hidden rounded-panel border border-linea bg-superficie">
          {SECCIONES.filter((s) => s.href !== "/panel").map((s) => {
            const Icono = ICONO_SECCION[s.href];
            return (
              <li key={s.href} className="border-b border-linea/70 last:border-0">
                <Link
                  href={s.href}
                  className="group flex items-center gap-4 px-4 py-4 transition-colors duration-150 hover:bg-papel/60 sm:px-5"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-sello/[0.07] text-sello">
                    {Icono && <Icono className="size-5" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-semibold text-tinta">{s.etiqueta}</span>
                    <span className="text-sm text-apagado">{DESCRIPCIONES[s.href]}</span>
                  </span>
                  <IconoSiguiente className="size-5 shrink-0 text-apagado transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-sello" />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </section>
  );
}

type Cifras =
  | { ok: false }
  | {
      ok: true;
      mes: string;
      obrasPublicadas: number;
      consultasCobradas: number;
      /** Ingreso del creador en unidades (diezmilésimas de USD), como en lib/ingresos. */
      neto: number;
      estimado: boolean;
      diaLiquidacion: string;
    };

/**
 * Cifras del mes en curso. Mismas lecturas y cálculo que la página Ingresos (consultasCobradas +
 * pagos + resumenMensual), para que las dos muestren siempre el mismo número. La RLS limita todo a
 * las obras, consultas y pagos del creador.
 */
async function leerCifras(): Promise<Cifras> {
  const supabase = await crearClienteServidor();
  const mes = claveMes(new Date());
  const [filas, { data: pagos, error: errorPagos }, { count: obrasPublicadas, error: errorObras }] = await Promise.all([
    consultasCobradas(supabase, inicioMes(mes)),
    supabase.from("pagos").select(COLUMNAS_PAGOS).order("periodo_inicio", { ascending: false }).returns<FilaPago[]>(),
    // head: true pide solo el conteo, sin filas. "lista" es el estado que el panel muestra como «Publicada».
    supabase.from("obras").select(COLUMNAS_OBRAS, { count: "exact", head: true }).eq("estado", "lista"),
  ]);
  if (filas === null || errorPagos || errorObras) return { ok: false };

  const actual = resumenMensual(filas, pagos ?? [], mes).find((m) => m.mes === mes)!;
  return {
    ok: true,
    mes,
    obrasPublicadas: obrasPublicadas ?? 0,
    consultasCobradas: actual.consultasCobradas,
    neto: actual.reparto.neto,
    estimado: actual.tipo === "estimado",
    diaLiquidacion: `1 de ${nombreMes(mesSiguiente(mes)).toLowerCase()}`,
  };
}
