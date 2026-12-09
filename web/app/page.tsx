import Link from "next/link";

export default function Inicio() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-700">ECO</p>
      <h1 className="text-4xl font-bold">El medidor independiente de la IA</h1>
      <p className="text-lg text-zinc-600">
        Registra tus obras, decide si son libres, de pago o prohibidas, y cobra cuando una IA, agente o
        app las consulta.
      </p>
      <div className="flex gap-3">
        <Link href="/registro" className="rounded-md bg-emerald-700 px-4 py-2 font-medium text-white hover:bg-emerald-800">
          Crear cuenta
        </Link>
        <Link href="/ingresar" className="rounded-md border border-zinc-300 px-4 py-2 font-medium hover:bg-white">
          Iniciar sesión
        </Link>
      </div>
    </main>
  );
}
