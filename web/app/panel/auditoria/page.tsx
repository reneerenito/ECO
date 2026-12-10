import Link from "next/link";
import { Aviso } from "@/components/campo";
import {
  ESTADO_CORRIDA,
  MENSAJE_FALLO,
  NIVEL,
  NIVELES,
  agruparPorObra,
  esNivel,
  formatearP,
  leerMes,
  mesesRecientes,
  nombrePeriodo,
  type Informe,
} from "@/lib/auditoria";
import { COLUMNAS_AUDITORIA_PREFERENCIAS } from "@/lib/columnas";
import { formatearFechaHora } from "@/lib/formato";
import { claveMes, nombreMes } from "@/lib/ingresos";
import { obtenerInforme } from "@/lib/informe";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { FormularioConsentimiento } from "./formulario";

export const metadata = { title: "Auditoría · ECO" };

const COLOR_NIVEL: Record<string, string> = {
  evidencia: "bg-red-100 text-red-900",
  indicio: "bg-amber-100 text-amber-900",
  sin_hallazgos: "bg-emerald-100 text-emerald-900",
  invalido: "bg-zinc-200 text-zinc-700",
  no_evaluado: "bg-zinc-100 text-zinc-600",
};

function InsigniaNivel({ nivel }: { nivel: string }) {
  const etiqueta = esNivel(nivel) ? NIVEL[nivel].etiqueta : nivel;
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${COLOR_NIVEL[nivel] ?? "bg-zinc-100"}`}>
      {etiqueta}
    </span>
  );
}

export default async function Pagina({ searchParams }: PageProps<"/panel/auditoria">) {
  const titular = await requerirTitular();
  const mesCrudo = (await searchParams).mes;
  const mes = leerMes(mesCrudo);
  // Mes elegido fuera de la lista (URL escrita a mano): se agrega para que la lista lo muestre.
  const recientes = mesesRecientes(claveMes(new Date()));
  const opcionesMes = mes && !recientes.includes(mes) ? [mes, ...recientes] : recientes;
  const mesInvalido = typeof mesCrudo === "string" && mesCrudo !== "" && !mes;

  const supabase = await crearClienteServidor();
  const [{ data: preferencias, error: errorPreferencias }, resultado] = await Promise.all([
    supabase.from("auditoria_preferencias").select(COLUMNAS_AUDITORIA_PREFERENCIAS).maybeSingle(),
    obtenerInforme(titular.id, mes),
  ]);
  // Sin fila no se audita (opt_in, informe-contrato.md §8).
  const activa = preferencias?.auditoria_activa === true;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-2xl font-semibold">Auditoría</h1>
        <p className="mt-1 text-sm text-zinc-600">
          Cada mes ECO revisa si algunos modelos de IA reproducen la marca que lleva la copia de tus obras. Es evidencia
          estadística para negociar, no una garantía legal.
        </p>
      </header>

      <section className="rounded-lg border border-zinc-200 bg-white p-5">
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-semibold">Consentimiento</h2>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${activa ? "bg-emerald-100 text-emerald-900" : "bg-zinc-200 text-zinc-700"}`}>
            {activa ? "Activa" : "Inactiva"}
          </span>
        </div>
        {errorPreferencias ? (
          <Aviso tipo="error">No pudimos leer tu preferencia de auditoría. Recarga la página.</Aviso>
        ) : (
          <FormularioConsentimiento activa={activa} />
        )}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-semibold">Informe {resultado.ok && resultado.informe.periodo ? `de ${nombrePeriodo(resultado.informe.periodo)}` : ""}</h2>
          <form method="get" className="flex items-end gap-2 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-zinc-600">Mes</span>
              <select name="mes" defaultValue={mes ?? ""} className="rounded-md border border-zinc-300 bg-white px-2 py-1">
                <option value="">Más reciente</option>
                {opcionesMes.map((m) => (
                  <option key={m} value={m}>{nombreMes(m)}</option>
                ))}
              </select>
            </label>
            <button type="submit" className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 hover:bg-zinc-50">Ver</button>
          </form>
        </div>

        {mesInvalido && <Aviso tipo="info">Ese mes no es válido. Te mostramos el informe más reciente.</Aviso>}

        {resultado.ok ? (
          <VistaInforme informe={resultado.informe} truncado={resultado.truncado} />
        ) : resultado.fallo.tipo === "sin_informe" ? (
          <div className="rounded-lg border border-dashed border-zinc-300 bg-white p-6 text-center">
            <p className="font-medium">{MENSAJE_FALLO.sin_informe}{mes ? ` para ${nombrePeriodo(mes)}` : ""}</p>
            <p className="mt-1 text-sm text-zinc-600">
              {activa
                ? "El informe aparece cuando termina la corrida mensual en la que entran tus obras."
                : "Activa la auditoría para que tus obras entren en la próxima corrida mensual."}
            </p>
          </div>
        ) : (
          <Aviso tipo={resultado.fallo.tipo === "parametro" ? "info" : "error"}>{MENSAJE_FALLO[resultado.fallo.tipo]}</Aviso>
        )}
      </section>

      <section className="rounded-lg border border-zinc-200 bg-white p-5 text-sm">
        <h2 className="mb-3 font-semibold">¿Qué significa cada nivel?</h2>
        <dl className="grid gap-3 sm:grid-cols-[auto_1fr]">
          {NIVELES.map((n) => (
            <div key={n} className="contents">
              <dt><InsigniaNivel nivel={n} /></dt>
              <dd className="text-zinc-700">{NIVEL[n].descripcion}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function VistaInforme({ informe, truncado }: { informe: Informe; truncado: boolean }) {
  const obras = agruparPorObra(informe.resultados);
  return (
    <div className="flex flex-col gap-4">
      {informe.rotulo && (
        <p className="rounded-md bg-fuchsia-600 px-3 py-2 text-center text-sm font-bold uppercase tracking-wide text-white">
          {informe.rotulo}: resultados simulados, no son hallazgos reales
        </p>
      )}

      <div className="rounded-lg border border-zinc-200 bg-white p-5">
        <p className="text-zinc-800">{informe.resumen}</p>
        {informe.estado_corrida && informe.estado_corrida !== "completada" && (
          <p className="mt-2 text-sm text-amber-800">Corrida: {ESTADO_CORRIDA[informe.estado_corrida] ?? informe.estado_corrida}.</p>
        )}
      </div>

      {informe.estado_corrida ? (
        <dl className="grid gap-3 sm:grid-cols-4">
          <Tarjeta titulo="Obras auditadas" valor={`${informe.obras_auditadas}${informe.cobertura ? ` de ${informe.cobertura.obras_elegibles}` : ""}`} nota="Cada mes se audita un grupo y se rotan las demás." />
          <Tarjeta titulo="Detecciones" valor={String(informe.detecciones)} nota="Pares obra-modelo con evidencia o indicio." />
          <Tarjeta titulo="Modelos sondeados" valor={String(informe.modelos_sondeados.length)} nota={informe.modelos_sondeados.join(", ") || "—"} />
          <Tarjeta titulo="Umbral (α)" valor={String(informe.alfa)} nota={`Corrección de ${informe.correccion === "holm" ? "Holm" : informe.correccion}.`} />
        </dl>
      ) : null}

      {informe.controles && informe.estado_corrida && (
        <p className="text-xs text-zinc-600">
          Controles de la corrida: {informe.controles.positivos_detectados} de {informe.controles.positivos_total} controles positivos detectados;{" "}
          {informe.controles.negativos_con_deteccion} de {informe.controles.negativos_total} negativos con falsa alarma.
          {informe.controles.modelos_invalidos.length > 0 && ` Modelos inválidos este mes: ${informe.controles.modelos_invalidos.join(", ")}.`}
        </p>
      )}

      {obras.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase text-zinc-500">
              <tr>
                <th className="px-4 py-2">Obra</th>
                <th className="px-4 py-2">Modelo</th>
                <th className="px-4 py-2">Prueba</th>
                <th className="px-4 py-2">Nivel</th>
                <th className="px-4 py-2" title="p-valor corregido con Holm">p ajustado</th>
              </tr>
            </thead>
            <tbody>
              {obras.flatMap((obra) =>
                obra.resultados.map((r, i) => (
                  <tr key={`${obra.obra_id}-${r.modelo}-${r.prueba}`} className={i === 0 ? "border-t border-zinc-200" : ""}>
                    <td className="px-4 py-2 align-top">
                      {i === 0 && <Link href={`/panel/obras/${obra.obra_id}`} className="font-medium underline-offset-2 hover:underline">{obra.titulo}</Link>}
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{r.modelo}</td>
                    <td className="px-4 py-2">{r.prueba === "difusa" ? "Difusa" : "Exacta"}</td>
                    <td className="px-4 py-2"><InsigniaNivel nivel={r.nivel} /></td>
                    <td className="px-4 py-2 tabular-nums">{formatearP(r.p_ajustado)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {truncado && (
        <Aviso tipo="info">Mostramos los primeros {informe.resultados.length} de {informe.pagina.total_resultados} resultados.</Aviso>
      )}

      <div className="rounded-lg border border-zinc-200 bg-white p-5 text-sm">
        <h3 className="mb-2 font-semibold">Límites de la auditoría</h3>
        <ul className="list-disc space-y-1 pl-5 text-zinc-700">
          {informe.limites.map((l) => <li key={l}>{l}</li>)}
        </ul>
        <p className="mt-3 text-xs text-zinc-500">
          Metodología {informe.version_metodologia}
          {informe.generado_en && ` · generado el ${formatearFechaHora(informe.generado_en)}`}
        </p>
      </div>
    </div>
  );
}

function Tarjeta({ titulo, valor, nota }: { titulo: string; valor: string; nota: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <dt className="text-xs uppercase text-zinc-500">{titulo}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{valor}</dd>
      <dd className="mt-1 text-xs text-zinc-500">{nota}</dd>
    </div>
  );
}
