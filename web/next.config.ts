import type { NextConfig } from "next";

// cacheComponents queda desactivado a propósito: todas las páginas del panel dependen de la sesión
// del creador (cookies) y muestran dinero y permisos que deben estar siempre al día. En el modo
// clásico, Next renderiza dinámicamente toda página que lee cookies, sin caché compartida.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
