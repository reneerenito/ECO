import { FormularioRegistro } from "./formulario";

export const metadata = { title: "Crear cuenta · ECO" };

export default function PaginaRegistro() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-2xl font-bold">Crear cuenta</h1>
      <p className="text-sm text-zinc-600">
        Si tu obra ya está registrada en ECO (por ejemplo, desde tu blog), usa el mismo correo: al confirmarlo, tu cuenta
        se enlaza con tus obras.
      </p>
      <FormularioRegistro />
    </main>
  );
}
