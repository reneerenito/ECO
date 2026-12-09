import { EnConstruccion } from "@/components/en-construccion";

export const metadata = { title: "Obras · ECO" };

export default function Pagina() {
  return <EnConstruccion titulo="Obras" etapa={2} descripcion="Aquí verás y administrarás tus obras: subir nuevas, cambiar su regla y precio, y retirarlas." />;
}
