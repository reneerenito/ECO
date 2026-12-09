import { EnConstruccion } from "@/components/en-construccion";

export const metadata = { title: "Auditoría · ECO" };

export default function Pagina() {
  return <EnConstruccion titulo="Auditoría" etapa={5} descripcion="Aquí podrás activar la auditoría y ver tu informe mensual." />;
}
