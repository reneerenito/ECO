"use client";
// Envía un formulario a una Server Action SIN que React lo reinicie al terminar.
// (Con <form action={fn}>, React 19 limpia los campos después de cada envío: si hubo un error de
// validación, el creador perdería lo que escribió.)
import { useActionState, useTransition, type FormEvent } from "react";

export function useAccionFormulario<E>(accion: (previo: Awaited<E>, datos: FormData) => Promise<E>, inicial: Awaited<E>) {
  const [estado, despachar, pendiente] = useActionState<E, FormData>(accion, inicial);
  const [, iniciar] = useTransition();
  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const datos = new FormData(evento.currentTarget);
    iniciar(() => despachar(datos));
  }
  return [estado, alEnviar, pendiente] as const;
}
