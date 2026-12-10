import { Aviso } from "@/components/campo";
import { COLUMNAS_CONSULTAS_INGRESOS, COLUMNAS_PAGOS } from "@/lib/columnas";
import { formatearDinero, formatearFecha } from "@/lib/formato";
import {
  aUsd, claveMes, inicioMes, mesAnterior, mesSiguiente, nombreMes, resumenMensual, type FilaConsultaIngreso,
  type FilaPago,
} from "@/lib/ingresos";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";

export const metadata = { title: "Ingresos · ECO" };

const MESES_HISTORIAL = 12;
const PAGINA_POSTGREST = 1000; // max_rows de supabase/config.jsonc

interface Pago extends FilaPago {
  id: string;
  referencia_externa: string | null;
  creado_en: string;
}

const ESTADO_PAGO: Record<string, { etiqueta: string; clase: string }> = {
  pendiente: { etiqueta: "Pendiente de pago", clase: "bg-amber-100 text-amber-900" },
  pagado: { etiqueta: "Pagado", clase: "bg-emerald-100 text-emerald-900" },
  cancelado: { etiqueta: "Cancelado", clase: "bg-zinc-200 text-zinc-700" },
};

type Cliente = Awaited<ReturnType<typeof crearClienteServidor>>;

/** Lee las consultas cobradas desde `desde`, en páginas de 1000 (límite de PostgREST). */
async function consultasCobradas(supabase: Cliente, desde: string): Promise<FilaConsultaIngreso[] | null> {
  const filas: FilaConsultaIngreso[] = [];
  for (let inicio = 0; ; inicio += PAGINA_POSTGREST) {
    const { data, error } = await supabase
      .from("consultas")
      .select(COLUMNAS_CONSULTAS_INGRESOS)
      .eq("resultado", "respondida")
      .eq("pagada", true)
      .gte("creado_en", desde)
      .order("id")
      .range(inicio, inicio + PAGINA_POSTGREST - 1)
      .returns<FilaConsultaIngreso[]>();
    if (error) return null;
    filas.push(...(data ?? []));
    if (!data || data.length < PAGINA_POSTGREST) return filas;
  }
}

function Tarjeta({ titulo, valor, nota }: { titulo: string; valor: string; nota?: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <p className="text-sm text-zinc-600">{titulo}</p>
      <p className="text-2xl font-bold tabular-nums">{valor}</p>
      {nota && <p className="text-xs text-zinc-500">{nota}</p>}
    </div>
  );
}

export default async function PaginaIngresos() {
  await requerirTitular();
  const supabase = await crearClienteServidor();

  const mesActual = claveMes(new Date());
  let mesInicial = mesActual;
  for (let i = 1; i < MESES_HISTORIAL; i++) mesInicial = mesAnterior(mesInicial);

  // RLS: consultas de SUS obras y SUS pagos.
  const [filas, { data: pagos, error: errorPagos }] = await Promise.all([
    consultasCobradas(supabase, inicioMes(mesInicial)),
    supabase.from("pagos").select(COLUMNAS_PAGOS).order("periodo_inicio", { ascending: false }).returns<Pago[]>(),
  ]);

  if (filas === null || errorPagos) {
    return <Aviso tipo="error">No pudimos cargar tus ingresos. Recarga la página.</Aviso>;
  }

  const meses = resumenMensual(filas, pagos ?? [], mesActual).filter((m) => m.mes >= mesInicial);
  const actual = meses.find((m) => m.mes === mesActual)!;
  const diaLiquidacion = `1 de ${nombreMes(mesSiguiente(mesActual)).toLowerCase()}`;

  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">Ingresos</h1>
        <p className="text-zinc-600">Lo que cobraron tus obras, la comisión de ECO y lo que recibes tú.</p>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="font-semibold">
          {nombreMes(mesActual)} <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Estimado</span>
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="Consultas cobradas" valor={String(actual.consultasCobradas)} />
          <Tarjeta titulo="Cobrado a las IA" valor={formatearDinero(aUsd(actual.reparto.total))} />
          <Tarjeta titulo={`Comisión de ECO (${actual.comisionPct}%)`} valor={`− ${formatearDinero(aUsd(actual.reparto.comision))}`} />
          <Tarjeta titulo="Tu ingreso" valor={formatearDinero(aUsd(actual.reparto.neto))} nota={`Se liquida el ${diaLiquidacion}.`} />
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="font-semibold">Por mes</h2>
        <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
              <tr>
                <th className="px-4 py-2 font-medium">Mes</th>
                <th className="px-4 py-2 text-right font-medium">Consultas cobradas</th>
                <th className="px-4 py-2 text-right font-medium">Cobrado</th>
                <th className="px-4 py-2 text-right font-medium">Comisión ECO</th>
                <th className="px-4 py-2 text-right font-medium">Tu ingreso</th>
                <th className="px-4 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {meses.map((m) => (
                <tr key={m.mes} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-2">{nombreMes(m.mes)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.consultasCobradas}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatearDinero(aUsd(m.reparto.total))}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatearDinero(aUsd(m.reparto.comision))} <span className="text-xs text-zinc-500">({m.comisionPct}%)</span>
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">{formatearDinero(aUsd(m.reparto.neto))}</td>
                  <td className="px-4 py-2">
                    {m.tipo === "liquidado" ? (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PAGO[m.estadoPago ?? ""]?.clase ?? ""}`}>
                        Liquidado · {ESTADO_PAGO[m.estadoPago ?? ""]?.etiqueta ?? m.estadoPago}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                        {m.mes === mesActual ? "En curso (estimado)" : "Por liquidar (estimado)"}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="font-semibold">Historial de liquidaciones</h2>
        {pagos && pagos.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Periodo</th>
                  <th className="px-4 py-2 text-right font-medium">Consultas</th>
                  <th className="px-4 py-2 text-right font-medium">Cobrado</th>
                  <th className="px-4 py-2 text-right font-medium">Comisión</th>
                  <th className="px-4 py-2 text-right font-medium">Tu ingreso</th>
                  <th className="px-4 py-2 font-medium">Estado</th>
                  <th className="px-4 py-2 font-medium">Referencia</th>
                </tr>
              </thead>
              <tbody>
                {pagos.map((p) => (
                  <tr key={p.id} className="border-b border-zinc-100 last:border-0">
                    <td className="whitespace-nowrap px-4 py-2">
                      {formatearFecha(`${p.periodo_inicio}T12:00:00Z`)} – {formatearFecha(`${p.periodo_fin}T12:00:00Z`)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{p.num_consultas}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatearDinero(p.total_cobrado)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatearDinero(p.comision)} <span className="text-xs text-zinc-500">({Number(p.comision_pct)}%)</span>
                    </td>
                    <td className="px-4 py-2 text-right font-medium tabular-nums">{formatearDinero(p.monto_creador)}</td>
                    <td className="px-4 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PAGO[p.estado]?.clase ?? ""}`}>
                        {ESTADO_PAGO[p.estado]?.etiqueta ?? p.estado}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs text-zinc-600">{p.referencia_externa ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Aviso tipo="info">Todavía no tienes liquidaciones. La primera se genera al cerrar el mes en que cobres tu primera consulta.</Aviso>
        )}
      </div>

      <details className="rounded-lg border border-zinc-200 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium">¿Cómo se calcula?</summary>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-zinc-700">
          <li>Solo cuentan las consultas en que la IA aceptó pagar y recibió tu obra. Un «pago requerido» que no se pagó no suma.</li>
          <li>Cada obra usada en una consulta se cobra a su propio precio, así que recibes en proporción al uso de tus obras.</li>
          <li>ECO retiene una comisión ({actual.comisionPct}% hoy) y el resto es tuyo. El porcentaje aplicado queda guardado en cada liquidación.</li>
          <li>Los meses se cierran con la hora de la Ciudad de México. Al cerrar un mes se genera tu liquidación; mientras tanto la cifra es una estimación.</li>
          <li>Los pagos de este MVP son simulados: «Pagado» significa que la liquidación se registró como pagada, no una transferencia real.</li>
        </ul>
      </details>
    </section>
  );
}
