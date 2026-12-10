import { MarcoAcceso } from "@/components/ui/marco-acceso";
import { FormularioRegistro } from "./formulario";

export const metadata = { title: "Crear cuenta · ECO" };

export default function PaginaRegistro() {
  return (
    <MarcoAcceso
      titulo="Crear cuenta"
      descripcion="Si tu obra ya está registrada en ECO (por ejemplo, desde tu blog), usa el mismo correo: al confirmarlo, tu cuenta se enlaza con tus obras."
    >
      <FormularioRegistro />
    </MarcoAcceso>
  );
}
