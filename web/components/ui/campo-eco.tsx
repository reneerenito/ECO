"use client";
// Campo de eco: animación de fondo de ECO (canvas, sin dependencias).
// Desde un punto (la obra sellada) salen ondas que se expanden; a su paso encienden puntos dispuestos
// en anillos, como las obras que alcanza una consulta. Es decorativo (aria-hidden, sin eventos).
//  * Se detiene cuando sale de la pantalla (IntersectionObserver) y el navegador lo pausa en pestañas ocultas.
//  * Con «reducir movimiento» dibuja un solo cuadro fijo.
//  * Se adapta al tamaño de su contenedor y a pantallas de alta densidad.
import { useEffect, useRef } from "react";

interface Punto {
  x: number;
  y: number;
  distancia: number;
  radio: number;
  base: number;
}

export function CampoEco({
  color = "#0e6b52",
  origenX = 0.5,
  origenY = 0.5,
  periodo = 2400,
  className = "",
}: {
  /** Color de ondas y puntos (hex). */
  color?: string;
  /** Posición del origen dentro del lienzo, de 0 a 1. */
  origenX?: number;
  origenY?: number;
  /** Milisegundos entre una onda y la siguiente. */
  periodo?: number;
  className?: string;
}) {
  const lienzo = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = lienzo.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reducir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const rgba = (a: number) => `rgba(${r},${g},${b},${a})`;

    let ancho = 0;
    let alto = 0;
    let ox = 0;
    let oy = 0;
    let alcance = 0;
    let puntos: Punto[] = [];
    let cuadro = 0;
    let visible = true;
    const inicio = performance.now();

    // Pseudoaleatorio con semilla fija: el dibujo es el mismo en cada visita.
    let semilla = 7;
    const azar = () => {
      semilla = (semilla * 16807) % 2147483647;
      return (semilla - 1) / 2147483646;
    };

    function medir() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ancho = canvas!.clientWidth;
      alto = canvas!.clientHeight;
      canvas!.width = Math.round(ancho * dpr);
      canvas!.height = Math.round(alto * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ox = ancho * origenX;
      oy = alto * origenY;
      alcance = Math.hypot(Math.max(ox, ancho - ox), Math.max(oy, alto - oy));

      // Puntos en anillos concéntricos, con un poco de desorden para que no parezca una rejilla.
      semilla = 7;
      puntos = [];
      const separacion = 34;
      for (let anillo = 2; anillo * separacion < alcance && puntos.length < 320; anillo++) {
        const radioAnillo = anillo * separacion;
        const cantidad = Math.floor((2 * Math.PI * radioAnillo) / 46);
        for (let i = 0; i < cantidad; i++) {
          const angulo = (i / cantidad) * Math.PI * 2 + azar() * 0.35;
          const d = radioAnillo + (azar() - 0.5) * 12;
          const x = ox + Math.cos(angulo) * d;
          const y = oy + Math.sin(angulo) * d;
          if (x < -4 || y < -4 || x > ancho + 4 || y > alto + 4) continue;
          puntos.push({ x, y, distancia: d, radio: 0.9 + azar() * 0.9, base: 0.1 + azar() * 0.12 });
        }
      }
    }

    function dibujar(ahora: number) {
      ctx!.clearRect(0, 0, ancho, alto);
      if (alcance <= 0) return; // lienzo sin tamaño (oculto): nada que dibujar
      // requestAnimationFrame entrega la hora de INICIO del cuadro, que puede ser anterior a `inicio`:
      // sin el Math.max, el primer cuadro daría un tiempo (y un radio) negativo.
      const t = Math.max(0, ahora - inicio);
      const velocidad = alcance / (periodo * 2.6); // px por ms: cada onda cruza el lienzo en ~2.6 periodos
      const ondas: { radio: number; fuerza: number }[] = [];
      for (let k = 0; k < 4; k++) {
        const radio = ((t + k * periodo) % (periodo * 4)) * velocidad;
        if (radio <= 0 || radio > alcance) continue;
        ondas.push({ radio, fuerza: 1 - radio / alcance });
      }

      // Ondas: círculos finos que se desvanecen al alejarse.
      ctx!.lineWidth = 1;
      for (const o of ondas) {
        ctx!.beginPath();
        ctx!.arc(ox, oy, o.radio, 0, Math.PI * 2);
        ctx!.strokeStyle = rgba(0.35 * o.fuerza);
        ctx!.stroke();
      }

      // Puntos: se encienden cuando una onda pasa cerca.
      for (const p of puntos) {
        let brillo = 0;
        for (const o of ondas) {
          const cerca = 1 - Math.abs(p.distancia - o.radio) / 18;
          if (cerca > 0) brillo = Math.max(brillo, cerca * o.fuerza);
        }
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, p.radio + brillo * 1.6, 0, Math.PI * 2);
        ctx!.fillStyle = rgba(Math.min(1, p.base + brillo * 0.85));
        ctx!.fill();
      }

      // El origen: el sello.
      ctx!.beginPath();
      ctx!.arc(ox, oy, 4, 0, Math.PI * 2);
      ctx!.fillStyle = rgba(0.9);
      ctx!.fill();
    }

    function bucle(ahora: number) {
      dibujar(ahora);
      if (visible) cuadro = requestAnimationFrame(bucle);
    }

    medir();
    if (reducir) {
      // Cuadro fijo: tres ondas quietas, como el logotipo.
      dibujar(inicio + periodo * 0.9);
      const alCambiar = new ResizeObserver(() => {
        medir();
        dibujar(inicio + periodo * 0.9);
      });
      alCambiar.observe(canvas);
      return () => alCambiar.disconnect();
    }

    const alCambiar = new ResizeObserver(medir);
    alCambiar.observe(canvas);
    const enPantalla = new IntersectionObserver(([entrada]) => {
      const antes = visible;
      visible = entrada.isIntersecting;
      if (visible && !antes) cuadro = requestAnimationFrame(bucle);
    });
    enPantalla.observe(canvas);
    cuadro = requestAnimationFrame(bucle);

    return () => {
      cancelAnimationFrame(cuadro);
      alCambiar.disconnect();
      enPantalla.disconnect();
    };
  }, [color, origenX, origenY, periodo]);

  return <canvas ref={lienzo} aria-hidden="true" className={`pointer-events-none block size-full ${className}`} />;
}
