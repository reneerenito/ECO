// Se muestra dentro del panel cuando una página llama a notFound(), por ejemplo una obra que no existe.
// Por la RLS, una obra de otra cuenta se ve igual que una inexistente: el texto no distingue.
import Link from "next/link";
import { claseBoton } from "@/components/ui/boton";
import { EstadoVacio } from "@/components/ui/estado-vacio";

export default function NoEncontradoPanel() {
  return (
    <EstadoVacio
      titulo="No encontramos lo que buscas"
      acciones={
        <>
          <Link href="/panel/obras" className={claseBoton("principal")}>
            Ver mis obras
          </Link>
          <Link href="/panel" className={claseBoton("secundario")}>
            Ir al resumen
          </Link>
        </>
      }
    >
      El enlace puede estar incompleto, o la obra no existe o no está en tu cuenta.
    </EstadoVacio>
  );
}
