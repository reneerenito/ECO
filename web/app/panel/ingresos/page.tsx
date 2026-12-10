import { Aviso } from "@/components/campo";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { Insignia, type TonoInsignia } from "@/components/ui/insignia";
import { CLASE_FILA, CabeceraTabla, Tabla, Td, Th } from "@/components/ui/tabla";
import { TarjetaDato } from "@/components/ui/tarjeta-dato";
import { IconoSiguiente } from "@/components/ui/iconos";
import { COLUMNAS_PAGOS } from "@/lib/columnas";
import { formatearDinero, formatearFecha } from "@/lib/formato";
import {
  aUsd, claveMes, inicioMes, mesAnterior, mesSiguiente, nombreMes, resumenMensual, type FilaPago,
} from "@/lib/ingresos";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { consultasCobradas } from "./datos";

export const metadata = { title: "Ingresos · ECO" };

const MESES_HISTORIAL = 12;

interface Pago extends FilaPago {
  id: string;
  referencia_externa: string | null;
  creado_en: string;
}

const ESTADO_PAGO: Record<string, { etiqueta: string; tono: TonoInsignia }> = {
  pendiente: { etiqueta: "Pendiente de pago", tono: "ambar" },
  pagado: { etiqueta: "Pagado", tono: "verde" },
  cancelado: { etiqueta: "Cancelado", tono: "gris" },
};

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
    <section className="flex flex-col gap-10">
      <EncabezadoPagina titulo="Ingresos" descripcion="Lo que cobraron tus obras, la comisión de ECO y lo que recibes tú." />

      <section aria-labelledby="mes-actual" className="flex flex-col gap-3">
        <h2 id="mes-actual" className="flex items-center gap-2 font-semibold">
          {nombreMes(mesActual)} <Insignia tono="ambar">Estimado</Insignia>
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TarjetaDato titulo="Consultas cobradas" valor={String(actual.consultasCobradas)} />
          <TarjetaDato titulo="Cobrado a las IA" valor={formatearDinero(aUsd(actual.reparto.total))} />
          <TarjetaDato titulo={`Comisión de ECO (${actual.comisionPct}%)`} valor={`− ${formatearDinero(aUsd(actual.reparto.comision))}`} />
          <TarjetaDato
            titulo="Tu ingreso"
            valor={formatearDinero(aUsd(actual.reparto.neto))}
            nota={`Se liquida el ${diaLiquidacion}.`}
            destacado
          />
        </div>
      </section>

      <section aria-labelledby="por-mes" className="flex flex-col gap-3">
        <h2 id="por-mes" className="font-semibold">Por mes</h2>
        <Tabla etiqueta="Ingresos por mes">
          <CabeceraTabla>
            <tr>
              <Th>Mes</Th>
              <Th numerico>Consultas cobradas</Th>
              <Th numerico>Cobrado</Th>
              <Th numerico>Comisión ECO</Th>
              <Th numerico>Tu ingreso</Th>
              <Th>Estado</Th>
            </tr>
          </CabeceraTabla>
          <tbody>
            {meses.map((m) => (
              <tr key={m.mes} className={CLASE_FILA}>
                <Td className="whitespace-nowrap font-medium">{nombreMes(m.mes)}</Td>
                <Td numerico>{m.consultasCobradas}</Td>
                <Td numerico>{formatearDinero(aUsd(m.reparto.total))}</Td>
                <Td numerico className="whitespace-nowrap">
                  {formatearDinero(aUsd(m.reparto.comision))} <span className="text-xs text-apagado">({m.comisionPct}%)</span>
                </Td>
                <Td numerico className="font-semibold">{formatearDinero(aUsd(m.reparto.neto))}</Td>
                <Td>
                  {m.tipo === "liquidado" ? (
                    <Insignia tono={ESTADO_PAGO[m.estadoPago ?? ""]?.tono ?? "gris"}>
                      Liquidado · {ESTADO_PAGO[m.estadoPago ?? ""]?.etiqueta ?? m.estadoPago}
                    </Insignia>
                  ) : (
                    <Insignia tono="ambar">
                      {m.mes === mesActual ? "En curso (estimado)" : "Por liquidar (estimado)"}
                    </Insignia>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      </section>

      <section aria-labelledby="liquidaciones" className="flex flex-col gap-3">
        <h2 id="liquidaciones" className="font-semibold">Historial de liquidaciones</h2>
        {pagos && pagos.length > 0 ? (
          <Tabla etiqueta="Historial de liquidaciones">
            <CabeceraTabla>
              <tr>
                <Th>Periodo</Th>
                <Th numerico>Consultas</Th>
                <Th numerico>Cobrado</Th>
                <Th numerico>Comisión</Th>
                <Th numerico>Tu ingreso</Th>
                <Th>Estado</Th>
                <Th>Referencia</Th>
              </tr>
            </CabeceraTabla>
            <tbody>
              {pagos.map((p) => (
                <tr key={p.id} className={CLASE_FILA}>
                  <Td className="whitespace-nowrap">
                    {formatearFecha(`${p.periodo_inicio}T12:00:00Z`)} – {formatearFecha(`${p.periodo_fin}T12:00:00Z`)}
                  </Td>
                  <Td numerico>{p.num_consultas}</Td>
                  <Td numerico>{formatearDinero(p.total_cobrado)}</Td>
                  <Td numerico className="whitespace-nowrap">
                    {formatearDinero(p.comision)} <span className="text-xs text-apagado">({Number(p.comision_pct)}%)</span>
                  </Td>
                  <Td numerico className="font-semibold">{formatearDinero(p.monto_creador)}</Td>
                  <Td>
                    <Insignia tono={ESTADO_PAGO[p.estado]?.tono ?? "gris"}>
                      {ESTADO_PAGO[p.estado]?.etiqueta ?? p.estado}
                    </Insignia>
                  </Td>
                  <Td className="font-mono text-xs text-apagado">{p.referencia_externa ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        ) : (
          <Aviso tipo="info">Todavía no tienes liquidaciones. La primera se genera al cerrar el mes en que cobres tu primera consulta.</Aviso>
        )}
      </section>

      <details className="group rounded-panel border border-linea bg-superficie text-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 font-semibold [&::-webkit-details-marker]:hidden">
          ¿Cómo se calcula?
          <IconoSiguiente className="size-5 shrink-0 text-apagado transition-transform duration-200 group-open:rotate-90" />
        </summary>
        <ul className="flex list-disc flex-col gap-2 border-t border-linea px-5 py-4 pl-10 text-apagado marker:text-sello">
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
