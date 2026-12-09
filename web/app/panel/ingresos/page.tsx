import { EnConstruccion } from "@/components/en-construccion";

export const metadata = { title: "Ingresos · ECO" };

export default function Pagina() {
  return <EnConstruccion titulo="Ingresos" etapa={3} descripcion="Aquí verás tus ingresos del mes, la comisión de ECO y tus liquidaciones." />;
}
