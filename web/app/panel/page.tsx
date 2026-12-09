import Link from "next/link";
import { obtenerTitular } from "@/lib/titular";
import { SECCIONES } from "./secciones";

export const metadata = { title: "Panel · ECO" };

const DESCRIPCIONES: Record<string, string> = {
  "/panel/obras": "Tus obras registradas, su regla (libre, de pago o prohibida) y su precio.",
  "/panel/consultas": "Cada vez que una IA o app usó una de tus obras.",
  "/panel/ingresos": "Lo cobrado este mes, la comisión de ECO y tus liquidaciones.",
  "/panel/auditoria": "Tu consentimiento y el informe mensual de auditoría.",
  "/panel/perfil": "Tu nombre, tu feed RSS y las reglas por defecto de tus obras nuevas.",
};

export default async function Resumen() {
  // El layout ya comprobó la sesión; aquí solo se lee el nombre (la consulta no se repite: cache de React).
  const resultado = await obtenerTitular();
  const nombre = resultado.estado === "ok" ? resultado.titular.nombre : "";
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Hola, {nombre}</h1>
        <p className="text-zinc-600">Este es tu panel de creador en ECO.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {SECCIONES.filter((s) => s.href !== "/panel").map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="block rounded-lg border border-zinc-200 bg-white p-4 hover:border-emerald-700">
              <p className="font-semibold">{s.etiqueta}</p>
              <p className="text-sm text-zinc-600">{DESCRIPCIONES[s.href]}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
