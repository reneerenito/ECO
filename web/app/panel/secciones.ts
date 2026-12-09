// Secciones del panel. Módulo compartido (sin "use client") para que lo usen tanto Server como
// Client Components: un valor exportado desde un archivo "use client" llega al servidor como
// referencia de cliente, no como el arreglo real.
export const SECCIONES = [
  { href: "/panel", etiqueta: "Resumen" },
  { href: "/panel/obras", etiqueta: "Obras" },
  { href: "/panel/consultas", etiqueta: "Consultas" },
  { href: "/panel/ingresos", etiqueta: "Ingresos" },
  { href: "/panel/auditoria", etiqueta: "Auditoría" },
  { href: "/panel/perfil", etiqueta: "Perfil" },
] as const;
