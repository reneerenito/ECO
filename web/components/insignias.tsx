// Insignias de regla y de estado de una obra. Las etiquetas siguen viniendo de lib/obras;
// aquí solo se decide el tono y, para el estado, su icono (sistema «Sello y eco»).
import { ETIQUETA_ESTADO, ETIQUETA_REGLA, esEstado, esRegla, type EstadoObra } from "@/lib/obras";
import { IconoExclamacion, IconoPalomita, IconoReloj, IconoTache } from "./ui/iconos";
import { Insignia, type TonoInsignia } from "./ui/insignia";

const TONO_REGLA = {
  libre: "azul",
  de_pago: "verde",
  prohibido: "rojo",
} as const satisfies Record<string, TonoInsignia>;

const TONO_ESTADO = {
  procesando: "ambar",
  lista: "verde",
  error: "rojo",
  retirada: "gris",
} as const satisfies Record<EstadoObra, TonoInsignia>;

/**
 * Icono de cada estado: palomita = publicada; reloj = ECO aún la procesa; exclamación = error que
 * requiere volver a subirla; tache = retirada, ninguna IA puede consultarla.
 */
const ICONO_ESTADO = {
  lista: IconoPalomita,
  procesando: IconoReloj,
  error: IconoExclamacion,
  retirada: IconoTache,
} as const satisfies Record<EstadoObra, unknown>;

export function InsigniaRegla({ regla }: { regla: string }) {
  if (!esRegla(regla)) return <Insignia>{regla}</Insignia>;
  return <Insignia tono={TONO_REGLA[regla]}>{ETIQUETA_REGLA[regla]}</Insignia>;
}

export function InsigniaEstado({ estado }: { estado: string }) {
  if (!esEstado(estado)) return <Insignia>{estado}</Insignia>;
  const Icono = ICONO_ESTADO[estado];
  return (
    <Insignia tono={TONO_ESTADO[estado]} icono={<Icono className="size-3.5 shrink-0" strokeWidth={2} />}>
      {ETIQUETA_ESTADO[estado]}
    </Insignia>
  );
}
