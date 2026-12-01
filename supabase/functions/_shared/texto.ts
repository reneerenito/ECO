// Detecta el tipo de obra y extrae el texto consultable.
// MVP: texto (txt, md, html, pdf, docx). Audio, video e imagen se registran
// (hash + sello + original) pero su transcripción es una fase posterior.

import { normalizarTexto } from "./fragmentar.ts";

export type TipoObra = "texto" | "audio" | "video" | "imagen";

export class FormatoNoSoportado extends Error {}

const ENTIDADES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  ntilde: "ñ", Ntilde: "Ñ", uuml: "ü", Uuml: "Ü", iquest: "¿", iexcl: "¡",
  laquo: "«", raquo: "»", hellip: "…", mdash: "—", ndash: "–",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", euro: "€", copy: "©",
};

export function htmlATexto(html: string): string {
  const sinBloques = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote|section|article|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  return normalizarTexto(decodificarEntidades(sinBloques));
}

export function decodificarEntidades(texto: string): string {
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entera, ent: string) => {
    if (ent[0] === "#") {
      const codigo = ent[1].toLowerCase() === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(codigo) ? String.fromCodePoint(codigo) : entera;
    }
    return ENTIDADES[ent] ?? entera;
  });
}

export function pareceHtml(texto: string): boolean {
  return /<\/?(p|div|br|span|a|h[1-6]|ul|li|img|strong|em)\b[^>]*>/i.test(texto);
}

export function extension(nombre: string | undefined, mime: string): string {
  const deNombre = nombre?.split(".").pop()?.toLowerCase();
  if (deNombre && deNombre !== nombre?.toLowerCase() && /^[a-z0-9]{1,5}$/.test(deNombre)) return deNombre;
  const mapa: Record<string, string> = {
    "application/pdf": "pdf",
    "text/plain": "txt",
    "text/markdown": "md",
    "text/html": "html",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  };
  return mapa[mime.split(";")[0].trim()] ?? "bin";
}

export async function extraerTexto(
  bytes: Uint8Array,
  mime: string,
  nombre?: string,
): Promise<{ tipo: TipoObra; texto: string | null }> {
  const m = mime.split(";")[0].trim().toLowerCase();
  const ext = extension(nombre, m);

  if (m.startsWith("audio/")) return { tipo: "audio", texto: null };
  if (m.startsWith("video/")) return { tipo: "video", texto: null };
  if (m.startsWith("image/")) return { tipo: "imagen", texto: null };

  if (m === "application/pdf" || ext === "pdf") {
    const { extractText, getDocumentProxy } = await import("npm:unpdf@1");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    return { tipo: "texto", texto: normalizarTexto(String(text)) };
  }

  if (ext === "docx" || m.includes("wordprocessingml")) {
    // Un .docx es un zip; el texto vive en word/document.xml.
    const { unzipSync, strFromU8 } = await import("npm:fflate@0.8");
    const archivos = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
    const xml = archivos["word/document.xml"];
    if (!xml) throw new Error("El .docx no tiene word/document.xml");
    const parrafos = strFromU8(xml).split("</w:p>").map((p) =>
      [...p.replace(/<w:tab\/>/g, "<w:t> </w:t>").matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
        .map((t) => t[1]).join("")
    );
    return { tipo: "texto", texto: normalizarTexto(decodificarEntidades(parrafos.join("\n\n"))) };
  }

  const decodificado = new TextDecoder("utf-8").decode(bytes);
  if (m === "text/html" || ext === "html" || ext === "htm") {
    return { tipo: "texto", texto: htmlATexto(decodificado) };
  }
  if (m.startsWith("text/") || ["txt", "md", "markdown"].includes(ext)) {
    return { tipo: "texto", texto: pareceHtml(decodificado) ? htmlATexto(decodificado) : normalizarTexto(decodificado) };
  }

  throw new FormatoNoSoportado(
    `Formato no soportado: ${m || ext}. Usa PDF, Word (.docx), Markdown, texto, HTML, audio, video o imagen.`,
  );
}
