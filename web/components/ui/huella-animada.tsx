"use client";
// La huella: 64 caracteres hexadecimales que cambian rápido y se van fijando uno a uno hasta formar una
// huella SHA-256, como cuando ECO sella una obra. Al completarse aparece «Sellada»; unos segundos después
// se sella otra. Es decorativa (aria-hidden): no es la huella de ninguna obra real.
//  * Actualiza el texto directamente en el DOM (sin re-renderizar React en cada cuadro).
//  * Se detiene fuera de pantalla. Con «reducir movimiento» muestra una huella fija ya sellada.
import { useEffect, useRef, useState } from "react";
import { IconoPalomita } from "./iconos";

const HEX = "0123456789abcdef";
const LARGO = 64;
/** Primera huella (la que llega del servidor): SHA-256 de «ECO». */
const HUELLA_INICIAL = "324e8b98410eddfe86d7024f943fefde3254bb354745e299748148a18ee56554";

const MS_POR_CARACTER = 38;
const PAUSA_SELLADA = 3200;

function huellaAlAzar(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function HuellaAnimada({ className = "" }: { className?: string }) {
  const celdas = useRef<(HTMLSpanElement | null)[]>([]);
  const contenedor = useRef<HTMLDivElement>(null);
  const [sellada, setSellada] = useState(true);
  const [hora, setHora] = useState<string | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let objetivo = HUELLA_INICIAL;
    let fijados = 0;
    let fase: "sellando" | "pausa" = "sellando";
    let desde = performance.now();
    let ultimoRuido = 0;
    let cuadro = 0;
    let visible = true;

    const formato = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" });
    const pintar = (i: number, caracter: string, fijo: boolean) => {
      const celda = celdas.current[i];
      if (!celda) return;
      celda.textContent = caracter;
      celda.dataset.fijo = fijo ? "si" : "no";
    };

    function empezar(ahora: number) {
      objetivo = huellaAlAzar();
      fijados = 0;
      fase = "sellando";
      desde = ahora;
      setSellada(false);
    }

    function bucle(ahora: number) {
      if (fase === "sellando") {
        const debenEstar = Math.min(LARGO, Math.floor(Math.max(0, ahora - desde) / MS_POR_CARACTER));
        for (; fijados < debenEstar; fijados++) pintar(fijados, objetivo[fijados], true);
        // Los que faltan cambian al azar ~20 veces por segundo.
        if (ahora - ultimoRuido > 50) {
          ultimoRuido = ahora;
          for (let i = fijados; i < LARGO; i++) pintar(i, HEX[Math.floor(Math.random() * 16)], false);
        }
        if (fijados >= LARGO) {
          fase = "pausa";
          desde = ahora;
          setSellada(true);
          setHora(formato.format(new Date()));
        }
      } else if (ahora - desde > PAUSA_SELLADA) {
        empezar(ahora);
      }
      if (visible) cuadro = requestAnimationFrame(bucle);
    }

    const enPantalla = new IntersectionObserver(([entrada]) => {
      const antes = visible;
      visible = entrada.isIntersecting;
      if (visible && !antes) cuadro = requestAnimationFrame(bucle);
    });
    if (contenedor.current) enPantalla.observe(contenedor.current);

    // Primera pasada: empieza a «sellar» la huella inicial tras un momento.
    const espera = window.setTimeout(() => {
      fase = "sellando";
      fijados = 0;
      desde = performance.now();
      setSellada(false);
      cuadro = requestAnimationFrame(bucle);
    }, 700);

    return () => {
      window.clearTimeout(espera);
      cancelAnimationFrame(cuadro);
      enPantalla.disconnect();
    };
  }, []);

  return (
    <div
      ref={contenedor}
      aria-hidden="true"
      className={`flex flex-col gap-5 rounded-panel border border-linea bg-superficie/80 p-6 backdrop-blur-sm sm:p-7 ${className}`}
    >
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium text-apagado">Huella SHA-256</span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors duration-300 ${
            sellada ? "bg-sello/10 text-sello" : "bg-alerta/12 text-alerta"
          }`}
        >
          {sellada && <IconoPalomita className="size-3.5" strokeWidth={2} />}
          {sellada ? "Sellada" : "Calculando…"}
        </span>
      </div>

      <div className="grid grid-cols-16 gap-x-[0.15em] gap-y-1.5 font-mono text-[clamp(0.8rem,1.6vw,1.15rem)] leading-none">
        {Array.from({ length: LARGO }, (_, i) => (
          <span
            key={i}
            ref={(el) => {
              celdas.current[i] = el;
            }}
            data-fijo="si"
            className="text-center transition-colors duration-200 data-[fijo=no]:text-sello/45 data-[fijo=si]:text-tinta"
          >
            {HUELLA_INICIAL[i]}
          </span>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-linea pt-4 text-xs text-apagado">
        <span>Sellada en ECO</span>
        <span className="tabular-nums">{hora ?? "al registrar tu obra"}</span>
      </div>
    </div>
  );
}
