import { EnConstruccion } from "@/components/en-construccion";

export const metadata = { title: "Consultas · ECO" };

export default function Pagina() {
  return <EnConstruccion titulo="Consultas" etapa={3} descripcion="Aquí verás el historial de consultas a tus obras (sin la pregunta del comprador)." />;
}
