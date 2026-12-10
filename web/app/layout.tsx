import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ECO · Panel del creador",
  description: "Registra tus obras, define sus reglas de uso y cobra cuando una IA las consulta.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-zinc-50 text-zinc-900">{children}</body>
    </html>
  );
}
