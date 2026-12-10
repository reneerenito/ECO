import type { Metadata } from "next";
import { Hanken_Grotesk, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// next/font descarga las fuentes al compilar y las sirve desde el propio sitio (sin peticiones a Google
// en el navegador). Hanken Grotesk: toda la interfaz. IBM Plex Mono: solo datos técnicos (huellas,
// referencias, modelos).
const fuenteInterfaz = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-ui", display: "swap" });
const fuenteDatos = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-datos",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ECO · Panel del creador",
  description: "Registra tus obras, define sus reglas de uso y cobra cuando una IA las consulta.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`h-full antialiased ${fuenteInterfaz.variable} ${fuenteDatos.variable}`}>
      <body className="flex min-h-full flex-col bg-papel font-sans text-tinta">{children}</body>
    </html>
  );
}
