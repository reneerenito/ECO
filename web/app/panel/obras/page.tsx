import Link from "next/link";
import { Aviso } from "@/components/campo";
import { InsigniaEstado, InsigniaRegla } from "@/components/insignias";
import { claseBoton } from "@/components/ui/boton";
import { EncabezadoPagina } from "@/components/ui/encabezado-pagina";
import { EstadoVacio } from "@/components/ui/estado-vacio";
import { IconoMas } from "@/components/ui/iconos";
import { CLASE_FILA, CabeceraTabla, Tabla, Td, Th } from "@/components/ui/tabla";
import { COLUMNAS_OBRAS } from "@/lib/columnas";
import { formatearDinero, formatearFecha } from "@/lib/formato";
import type { Obra } from "@/lib/obras";
import { crearClienteServidor } from "@/lib/supabase/servidor";
import { requerirTitular } from "@/lib/titular";
import { ORIGEN } from "./etiquetas";

export const metadata = { title: "Obras · ECO" };

export default async function PaginaObras() {
  await requerirTitular();
  const supabase = await crearClienteServidor();
  // Sin filtro por creador: la RLS ("creador ve sus obras") ya devuelve solo las suyas.
  const { data, error } = await supabase
    .from("obras")
    .select(COLUMNAS_OBRAS)
    .order("creado_en", { ascending: false })
    .returns<Obra[]>();

  const precio = (obra: Obra) => (obra.regla === "de_pago" ? formatearDinero(obra.precio_por_consulta) : "—");

  return (
    <section className="flex flex-col gap-8">
      <EncabezadoPagina
        titulo="Obras"
        descripcion="Decide cómo puede usar cada obra una IA: libre, de pago o prohibida."
        acciones={
          <Link href="/panel/obras/nueva" className={claseBoton("principal")}>
            <IconoMas className="size-5" />
            Registrar obra
          </Link>
        }
      />

      {error && <Aviso tipo="error">No pudimos cargar tus obras. Recarga la página.</Aviso>}

      {data && data.length === 0 && (
        <EstadoVacio
          ondas
          titulo="Todavía no tienes obras"
          acciones={
            <>
              <Link href="/panel/obras/nueva" className={claseBoton("principal")}>
                Registrar obra
              </Link>
              <Link href="/panel/perfil" className={claseBoton("secundario")}>
                Conectar mi feed RSS
              </Link>
            </>
          }
        >
          Registra una o conecta tu feed RSS en Perfil: ECO sella cada obra y aplica la regla que elijas.
        </EstadoVacio>
      )}

      {data && data.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-apagado">
            {data.length} {data.length === 1 ? "obra" : "obras"}
          </p>

          {/* Móvil: una tarjeta por obra */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {data.map((obra) => (
              <li key={obra.id}>
                <Link
                  href={`/panel/obras/${obra.id}`}
                  className="flex flex-col gap-3 rounded-panel border border-linea bg-superficie p-4 transition-colors hover:border-apagado/40"
                >
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold text-tinta">{obra.titulo}</span>
                    <span className="text-xs text-apagado">
                      {ORIGEN[obra.origen] ?? obra.origen} · {formatearFecha(obra.sellado_en)}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <InsigniaRegla regla={obra.regla} />
                    <InsigniaEstado estado={obra.estado} />
                    {obra.regla === "de_pago" && (
                      <span className="ml-auto text-sm font-medium tabular-nums">{precio(obra)}</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {/* Tablet y escritorio: tabla */}
          <div className="hidden sm:block">
            <Tabla etiqueta="Tus obras">
              <CabeceraTabla>
                <tr>
                  <Th>Título</Th>
                  <Th>Regla</Th>
                  <Th numerico>Precio por consulta</Th>
                  <Th>Estado</Th>
                  <Th>Registrada</Th>
                </tr>
              </CabeceraTabla>
              <tbody>
                {data.map((obra) => (
                  <tr key={obra.id} className={CLASE_FILA}>
                    <Td>
                      <Link
                        href={`/panel/obras/${obra.id}`}
                        className="font-medium text-tinta underline-offset-2 hover:text-sello hover:underline"
                      >
                        {obra.titulo}
                      </Link>
                      <span className="block text-xs text-apagado">{ORIGEN[obra.origen] ?? obra.origen}</span>
                    </Td>
                    <Td><InsigniaRegla regla={obra.regla} /></Td>
                    <Td numerico>{precio(obra)}</Td>
                    <Td><InsigniaEstado estado={obra.estado} /></Td>
                    <Td className="whitespace-nowrap text-apagado">{formatearFecha(obra.sellado_en)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          </div>
        </div>
      )}
    </section>
  );
}
