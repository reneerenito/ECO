import { EnConstruccion } from "@/components/en-construccion";

export const metadata = { title: "Perfil · ECO" };

export default function Pagina() {
  return <EnConstruccion titulo="Perfil" etapa={2} descripcion="Aquí podrás cambiar tu nombre, tu feed RSS y las reglas por defecto." />;
}
