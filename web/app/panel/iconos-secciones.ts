// Icono de cada sección del panel. Módulo compartido (sin "use client"), como secciones.ts, para que
// lo usen tanto la navegación (Client Component) como el Resumen (Server Component).
import {
  IconoAuditoria, IconoConsultas, IconoIngresos, IconoObras, IconoPerfil, IconoResumen,
} from "@/components/ui/iconos";

export const ICONO_SECCION: Record<string, (p: { className?: string }) => React.ReactNode> = {
  "/panel": IconoResumen,
  "/panel/obras": IconoObras,
  "/panel/consultas": IconoConsultas,
  "/panel/ingresos": IconoIngresos,
  "/panel/auditoria": IconoAuditoria,
  "/panel/perfil": IconoPerfil,
};
