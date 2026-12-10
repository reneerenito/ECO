// Iconos propios de ECO (sin dependencias): 20×20, trazo de 1.5 px, color heredado (currentColor).
// Son decorativos por defecto (aria-hidden): el texto que los acompaña es lo que se lee.
// Si un icono va solo (botón de menú), el botón debe llevar aria-label.
import type { SVGProps } from "react";

type PropsIcono = SVGProps<SVGSVGElement>;

function Icono({ children, className = "size-5", ...resto }: PropsIcono) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...resto}
    >
      {children}
    </svg>
  );
}

/* Secciones del panel */

export function IconoResumen(p: PropsIcono) {
  return (
    <Icono {...p}>
      <rect x="3" y="3" width="6" height="7" rx="1.5" />
      <rect x="11" y="3" width="6" height="4" rx="1.5" />
      <rect x="11" y="9" width="6" height="8" rx="1.5" />
      <rect x="3" y="12" width="6" height="5" rx="1.5" />
    </Icono>
  );
}

/** Obras: una hoja con su sello. */
export function IconoObras(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M11.5 2.5H6A1.5 1.5 0 0 0 4.5 4v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5l-4-4Z" />
      <path d="M11.5 2.5v4h4" />
      <circle cx="10" cy="12" r="2" />
    </Icono>
  );
}

/** Consultas: un punto y su eco. */
export function IconoConsultas(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="5" cy="10" r="1.75" fill="currentColor" stroke="none" />
      <path d="M9 6.5a5 5 0 0 1 0 7" />
      <path d="M12.5 4a8.5 8.5 0 0 1 0 12" />
      <path d="M16 2.5a11 11 0 0 1 0 15" opacity=".55" />
    </Icono>
  );
}

export function IconoIngresos(p: PropsIcono) {
  return (
    <Icono {...p}>
      <rect x="2.5" y="5" width="15" height="10" rx="2" />
      <circle cx="10" cy="10" r="2.25" />
      <path d="M5.5 8v4M14.5 8v4" />
    </Icono>
  );
}

/** Auditoría: una lupa sobre una marca de verificación. */
export function IconoAuditoria(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="8.5" cy="8.5" r="5.5" />
      <path d="m12.5 12.5 4.5 4.5" />
      <path d="m6.25 8.75 1.5 1.5 3-3" />
    </Icono>
  );
}

export function IconoPerfil(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="10" cy="7" r="3.25" />
      <path d="M3.75 17c.75-3 3.25-4.75 6.25-4.75s5.5 1.75 6.25 4.75" />
    </Icono>
  );
}

/* Acciones y navegación */

export function IconoMas(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M10 4.5v11M4.5 10h11" />
    </Icono>
  );
}

export function IconoSalir(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3" />
      <path d="M13 6.5 16.5 10 13 13.5M16.5 10H8" />
    </Icono>
  );
}

export function IconoMenu(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M3.5 6h13M3.5 10h13M3.5 14h13" />
    </Icono>
  );
}

export function IconoCerrar(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="m5 5 10 10M15 5 5 15" />
    </Icono>
  );
}

export function IconoAtras(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M15.5 10h-11M9 5.5 4.5 10 9 14.5" />
    </Icono>
  );
}

export function IconoAnterior(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="m12 5-5 5 5 5" />
    </Icono>
  );
}

export function IconoSiguiente(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="m8 5 5 5-5 5" />
    </Icono>
  );
}

/* Avisos */

export function IconoInfo(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M10 9v4.5" />
      <circle cx="10" cy="6.4" r=".4" fill="currentColor" />
    </Icono>
  );
}

export function IconoAlerta(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M8.7 3.3 2.4 14.5A1.5 1.5 0 0 0 3.7 16.75h12.6a1.5 1.5 0 0 0 1.3-2.25L11.3 3.3a1.5 1.5 0 0 0-2.6 0Z" />
      <path d="M10 7.75v3.75" />
      <circle cx="10" cy="13.9" r=".4" fill="currentColor" />
    </Icono>
  );
}

export function IconoExito(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="10" cy="10" r="7.25" />
      <path d="m6.75 10.25 2.25 2.25 4.25-4.5" />
    </Icono>
  );
}

/* Modos de registro de una obra */

export function IconoArchivo(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M10 13V3.5M6.5 7 10 3.5 13.5 7" />
      <path d="M3.5 12.5v2A2 2 0 0 0 5.5 16.5h9a2 2 0 0 0 2-2v-2" />
    </Icono>
  );
}

export function IconoTexto(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M4 5h12M4 8.5h12M4 12h8M4 15.5h5" />
    </Icono>
  );
}

export function IconoEnlace(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M8.5 11.5a3 3 0 0 0 4.24 0l2.5-2.5a3 3 0 0 0-4.24-4.24l-.75.75" />
      <path d="M11.5 8.5a3 3 0 0 0-4.24 0l-2.5 2.5a3 3 0 0 0 4.24 4.24l.75-.75" />
    </Icono>
  );
}

/* Estados de una obra (dentro de insignias: se usan a 14 px con trazo de 2) */

/** Palomita: publicada. */
export function IconoPalomita(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" />
    </Icono>
  );
}

/** Tache: retirada (no disponible para ninguna IA). */
export function IconoTache(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
    </Icono>
  );
}

/** Signo de exclamación: con error (requiere que hagas algo). */
export function IconoExclamacion(p: PropsIcono) {
  return (
    <Icono {...p}>
      <path d="M10 4v8" />
      <circle cx="10" cy="15.75" r=".6" fill="currentColor" />
    </Icono>
  );
}

/** Reloj: procesando (ECO todavía está trabajando en ella). */
export function IconoReloj(p: PropsIcono) {
  return (
    <Icono {...p}>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4l2.5 2" />
    </Icono>
  );
}
