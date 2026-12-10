import Link from "next/link";
import { Aviso, CLASE_ENTRADA } from "@/components/campo";
import { Paginacion } from "@/components/paginacion";
import { claseBoton } from "@/components/ui/boton";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { EstadoVacio } from "@/components/ui/estado-vacio";
import { Insignia, type TonoInsignia } from "@/components/ui/insignia";
import { CLASE_FILA, CabeceraTabla, Tabla, Td, Th } from "@/components/ui/tabla";
import { COLUMNAS_CONSULTAS } from "@/lib/columnas";
import {
  describirConsulta, leerFiltros, rangoPagina, RESULTADOS, totalPaginas, urlConsultas, type FilaConsulta,
} from "@/lib/consultas";
import { formatearDinero, formatearFechaHora } from "@/lib/formato";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";

export const metadata = { title: "Consultas · ECO" };

const ETIQUETA_FILTRO: Record<string, string> = {
  cobradas: "Cobradas",
  respondida: "Respondidas (cobradas y libres)",
  pago_requerido: "Pago requerido (no pagaron)",
  prohibida: "Bloqueadas",
  error: "Con error",
};

/** Tono de la insignia según la etiqueta que devuelve describirConsulta (lib/consultas). */
const TONO: Record<string, TonoInsignia> = {
  Cobrada: "verde",
  Libre: "azul",
  "Pago requerido": "ambar",
  Bloqueada: "rojo",
  Error: "gris",
};

export default async function PaginaConsultas({ searchParams }: PageProps<"/panel/consultas">) {
  await requerirTitular();
  const filtros = leerFiltros(await searchParams);
  const supabase = await crearClienteServidor();

  // La RLS ("creador ve consultas de sus obras") limita a las consultas de SUS obras.
  let consulta = supabase
    .from("consultas")
    .select(COLUMNAS_CONSULTAS, { count: "exact" })
    .order("creado_en", { ascending: false })
    .order("id", { ascending: false });
  if (filtros.obra) consulta = consulta.eq("obra_id", filtros.obra);
  if (filtros.resultado === "cobradas") consulta = consulta.eq("resultado", "respondida").eq("pagada", true);
  else if (filtros.resultado) consulta = consulta.eq("resultado", filtros.resultado);

  const [desde, hasta] = rangoPagina(filtros.pagina);
  const [{ data, count, error }, { data: obras }] = await Promise.all([
    consulta.range(desde, hasta).returns<FilaConsulta[]>(),
    supabase.from("obras").select("id, titulo").order("titulo"),
  ]);

  const total = count ?? 0;
  const paginas = totalPaginas(total);
  const fueraDeRango = error?.code === "PGRST103"; // pidió una página que ya no existe

  const hayFiltros = Boolean(filtros.obra || filtros.resultado);

  /** Lo cobrado: el monto; en «pago requerido», el precio que se pidió, tachado; si no, una raya. */
  const cobrado = (c: FilaConsulta, d: ReturnType<typeof describirConsulta>) =>
    d.cobrada ? (
      formatearDinero(c.costo)
    ) : c.resultado === "pago_requerido" ? (
      <span className="text-apagado" title="Precio que se pidió y no se pagó">
        <s>{formatearDinero(c.costo)}</s>
      </span>
    ) : (
      <span className="text-apagado">—</span>
    );

  const obra = (c: FilaConsulta) =>
    c.obra_id && c.obras ? (
      <Link href={`/panel/obras/${c.obra_id}`} className="font-medium text-tinta underline-offset-2 hover:text-sello hover:underline">
        {c.obras.titulo}
      </Link>
    ) : (
      "—"
    );

  return (
    <section className="flex flex-col gap-8">
      <EncabezadoPagina
        titulo="Consultas"
        descripcion="Cada fila es una obra tuya que una IA, agente o app usó al responder. Por privacidad no mostramos la pregunta ni quién consultó."
      />

      <form
        method="get"
        aria-label="Filtrar consultas"
        className="flex flex-col gap-3 rounded-panel border border-linea bg-superficie p-4 text-sm sm:flex-row sm:flex-wrap sm:items-end"
      >
        <label className="flex min-w-0 flex-col gap-1.5 sm:w-64">
          <span className="font-medium">Obra</span>
          <select name="obra" defaultValue={filtros.obra ?? ""} className={`${CLASE_ENTRADA} text-sm`}>
            <option value="">Todas</option>
            {(obras ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.titulo}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 sm:w-64">
          <span className="font-medium">Resultado</span>
          <select name="resultado" defaultValue={filtros.resultado ?? ""} className={`${CLASE_ENTRADA} text-sm`}>
            <option value="">Todos</option>
            {["cobradas", ...RESULTADOS].map((r) => (
              <option key={r} value={r}>{ETIQUETA_FILTRO[r]}</option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <button type="submit" className={claseBoton("principal")}>Filtrar</button>
          {hayFiltros && <Link href="/panel/consultas" className={claseBoton("fantasma")}>Quitar filtros</Link>}
        </div>
      </form>

      {error && !fueraDeRango && <Aviso tipo="error">No pudimos cargar las consultas. Recarga la página.</Aviso>}
      {fueraDeRango && (
        <Aviso tipo="info">
          Esa página ya no existe. <Link href={urlConsultas(filtros, { pagina: 1 })} className="underline">Volver a la primera</Link>.
        </Aviso>
      )}
      {data && data.length === 0 && (
        <EstadoVacio
          titulo={hayFiltros ? "No hay consultas con estos filtros" : "Todavía no hay consultas"}
          acciones={
            hayFiltros ? (
              <Link href="/panel/consultas" className={claseBoton("secundario")}>Quitar filtros</Link>
            ) : (
              <Link href="/panel/obras" className={claseBoton("secundario")}>Ver mis obras</Link>
            )
          }
        >
          {hayFiltros
            ? "Prueba con otra obra u otro resultado."
            : "Aparecerán aquí cuando una IA, agente o app use una de tus obras publicadas."}
        </EstadoVacio>
      )}

      {data && data.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-apagado tabular-nums">
            {total} {total === 1 ? "consulta" : "consultas"}
          </p>

          {/* Móvil: una tarjeta por consulta */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {data.map((c) => {
              const d = describirConsulta(c);
              return (
                <li key={c.id} className="flex flex-col gap-2 rounded-panel border border-linea bg-superficie p-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0">{obra(c)}</span>
                    <span className="shrink-0 font-medium tabular-nums">{cobrado(c, d)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Insignia tono={TONO[d.etiqueta] ?? "gris"}>{d.etiqueta}</Insignia>
                    <span className="text-xs text-apagado">{d.detalle}</span>
                  </div>
                  <span className="text-xs text-apagado">{formatearFechaHora(c.creado_en)}</span>
                </li>
              );
            })}
          </ul>

          {/* Tablet y escritorio: tabla */}
          <div className="hidden sm:block">
            <Tabla etiqueta="Consultas a tus obras">
              <CabeceraTabla>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Obra</Th>
                  <Th>Resultado</Th>
                  <Th numerico>Cobrado</Th>
                </tr>
              </CabeceraTabla>
              <tbody>
                {data.map((c) => {
                  const d = describirConsulta(c);
                  return (
                    <tr key={c.id} className={CLASE_FILA}>
                      <Td className="whitespace-nowrap text-apagado tabular-nums">{formatearFechaHora(c.creado_en)}</Td>
                      <Td>{obra(c)}</Td>
                      <Td>
                        <span className="flex flex-wrap items-center gap-2">
                          <Insignia tono={TONO[d.etiqueta] ?? "gris"}>{d.etiqueta}</Insignia>
                          <span className="text-xs text-apagado">{d.detalle}</span>
                        </span>
                      </Td>
                      <Td numerico className="whitespace-nowrap">{cobrado(c, d)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
          </div>
          <Paginacion pagina={filtros.pagina} total={paginas} url={(p) => urlConsultas(filtros, { pagina: p })} />
        </div>
      )}
    </section>
  );
}
