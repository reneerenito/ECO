import Link from "next/link";
import { Aviso } from "@/components/campo";
import { claseBoton } from "@/components/ui/boton";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { EstadoVacio } from "@/components/ui/estado-vacio";
import { Insignia, type TonoInsignia } from "@/components/ui/insignia";
import { Panel } from "@/components/ui/panel";
import { CabeceraTabla, Tabla, Td, Th } from "@/components/ui/tabla";
import { TarjetaDato } from "@/components/ui/tarjeta-dato";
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

const TONO_NIVEL: Record<string, TonoInsignia> = {
  evidencia: "rojo",
  indicio: "ambar",
  sin_hallazgos: "verde",
  invalido: "gris",
  no_evaluado: "gris",
};

function InsigniaNivel({ nivel }: { nivel: string }) {
  const etiqueta = esNivel(nivel) ? NIVEL[nivel].etiqueta : nivel;
  return (
    <Insignia tono={TONO_NIVEL[nivel] ?? "gris"}>
      {etiqueta}
    </Insignia>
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
    <div className="flex flex-col gap-10">
      <EncabezadoPagina
        titulo="Auditoría"
        descripcion="Cada mes ECO revisa si algunos modelos de IA reproducen la marca que lleva la copia de tus obras. Es evidencia estadística para negociar, no una garantía legal."
      />

      <Panel
        titulo="Consentimiento"
        acciones={
          <Insignia tono={activa ? "verde" : "gris"}>
            {activa ? "Activa" : "Inactiva"}
          </Insignia>
        }
      >
        {errorPreferencias ? (
          <Aviso tipo="error">No pudimos leer tu preferencia de auditoría. Recarga la página.</Aviso>
        ) : (
          <FormularioConsentimiento activa={activa} />
        )}
      </Panel>

      <section aria-labelledby="informe-titulo" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="informe-titulo" className="text-lg font-semibold">
            Informe {resultado.ok && resultado.informe.periodo ? `de ${nombrePeriodo(resultado.informe.periodo)}` : ""}
          </h2>
          <form method="get" aria-label="Elegir mes del informe" className="flex items-end gap-2 text-sm">
            <label className="flex flex-col gap-1.5">
              <span className="font-medium">Mes</span>
              <select
                name="mes"
                defaultValue={mes ?? ""}
                className="min-h-10 rounded-control border border-linea bg-superficie px-3 py-2 text-sm text-tinta transition-colors hover:border-apagado/50 focus-visible:border-sello focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-sello/20"
              >
                <option value="">Más reciente</option>
                {opcionesMes.map((m) => (
                  <option key={m} value={m}>{nombreMes(m)}</option>
                ))}
              </select>
            </label>
            <button type="submit" className={claseBoton("secundario")}>Ver</button>
          </form>
        </div>

        {mesInvalido && <Aviso tipo="info">Ese mes no es válido. Te mostramos el informe más reciente.</Aviso>}

        {resultado.ok ? (
          <VistaInforme informe={resultado.informe} truncado={resultado.truncado} />
        ) : resultado.fallo.tipo === "sin_informe" ? (
          <EstadoVacio titulo={`${MENSAJE_FALLO.sin_informe}${mes ? ` para ${nombrePeriodo(mes)}` : ""}`}>
            {activa
              ? "El informe aparece cuando termina la corrida mensual en la que entran tus obras."
              : "Activa la auditoría para que tus obras entren en la próxima corrida mensual."}
          </EstadoVacio>
        ) : (
          <Aviso tipo={resultado.fallo.tipo === "parametro" ? "info" : "error"}>{MENSAJE_FALLO[resultado.fallo.tipo]}</Aviso>
        )}
      </section>

      <Panel titulo="¿Qué significa cada nivel?" className="text-sm">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[auto_1fr]">
          {NIVELES.map((n) => (
            <div key={n} className="contents">
              <dt><InsigniaNivel nivel={n} /></dt>
              <dd className="text-apagado">{NIVEL[n].descripcion}</dd>
            </div>
          ))}
        </dl>
      </Panel>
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

      <div className="rounded-panel border border-linea bg-superficie p-5">
        <p className="max-w-prose leading-relaxed text-tinta">{informe.resumen}</p>
        {informe.estado_corrida && informe.estado_corrida !== "completada" && (
          <p className="mt-3">
            <Insignia tono="ambar">
              Corrida: {ESTADO_CORRIDA[informe.estado_corrida] ?? informe.estado_corrida}.
            </Insignia>
          </p>
        )}
      </div>

      {informe.estado_corrida ? (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TarjetaDato enLista titulo="Obras auditadas" valor={`${informe.obras_auditadas}${informe.cobertura ? ` de ${informe.cobertura.obras_elegibles}` : ""}`} nota="Cada mes se audita un grupo y se rotan las demás." />
          <TarjetaDato enLista titulo="Detecciones" valor={String(informe.detecciones)} nota="Pares obra-modelo con evidencia o indicio." destacado={informe.detecciones > 0} />
          <TarjetaDato enLista titulo="Modelos sondeados" valor={String(informe.modelos_sondeados.length)} nota={informe.modelos_sondeados.join(", ") || "—"} />
          <TarjetaDato enLista titulo="Umbral (α)" valor={String(informe.alfa)} nota={`Corrección de ${informe.correccion === "holm" ? "Holm" : informe.correccion}.`} />
        </dl>
      ) : null}

      {informe.controles && informe.estado_corrida && (
        <p className="text-xs text-apagado">
          Controles de la corrida: {informe.controles.positivos_detectados} de {informe.controles.positivos_total} controles positivos detectados;{" "}
          {informe.controles.negativos_con_deteccion} de {informe.controles.negativos_total} negativos con falsa alarma.
          {informe.controles.modelos_invalidos.length > 0 && ` Modelos inválidos este mes: ${informe.controles.modelos_invalidos.join(", ")}.`}
        </p>
      )}

      {obras.length > 0 && (
        <Tabla etiqueta="Resultados por obra y modelo">
          <CabeceraTabla>
            <tr>
              <Th>Obra</Th>
              <Th>Modelo</Th>
              <Th>Prueba</Th>
              <Th>Nivel</Th>
              <Th numerico title="p-valor corregido con Holm">p ajustado</Th>
            </tr>
          </CabeceraTabla>
          <tbody>
            {obras.flatMap((obra) =>
              obra.resultados.map((r, i) => (
                <tr
                  key={`${obra.obra_id}-${r.modelo}-${r.prueba}`}
                  className={`transition-colors duration-150 hover:bg-papel/50 ${i === 0 ? "border-t border-linea first:border-t-0" : ""}`}
                >
                  <Td className="align-top">
                    {i === 0 && (
                      <Link
                        href={`/panel/obras/${obra.obra_id}`}
                        className="font-medium text-tinta underline-offset-2 hover:text-sello hover:underline"
                      >
                        {obra.titulo}
                      </Link>
                    )}
                  </Td>
                  <Td className="font-mono text-xs">{r.modelo}</Td>
                  <Td>{r.prueba === "difusa" ? "Difusa" : "Exacta"}</Td>
                  <Td><InsigniaNivel nivel={r.nivel} /></Td>
                  <Td numerico className="font-mono text-xs">{formatearP(r.p_ajustado)}</Td>
                </tr>
              )),
            )}
          </tbody>
        </Tabla>
      )}
      {truncado && (
        <Aviso tipo="info">Mostramos los primeros {informe.resultados.length} de {informe.pagina.total_resultados} resultados.</Aviso>
      )}

      <div className="rounded-panel border border-linea bg-superficie p-5 text-sm sm:p-6">
        <h3 className="mb-3 font-semibold">Límites de la auditoría</h3>
        <ul className="list-disc space-y-1.5 pl-5 text-apagado marker:text-sello">
          {informe.limites.map((l) => <li key={l}>{l}</li>)}
        </ul>
        <p className="mt-4 border-t border-linea pt-3 text-xs text-apagado">
          Metodología {informe.version_metodologia}
          {informe.generado_en && ` · generado el ${formatearFechaHora(informe.generado_en)}`}
        </p>
      </div>
    </div>
  );
}
