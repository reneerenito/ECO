// Prompts de sondeo (design §8.1, §8.5 y §15; R3.4–3.6, R15.5–5b). Funciones puras salvo el hash
// (crypto.subtle). Todos los textos salen de auditoria_plantillas a través de CatalogoPlantillas.
//
// Reglas de seguridad:
// - Ningún prompt de obra (prefijo, recuerdo) ni de control negativo lleva un secreto: se verifica
//   con el detector contra todos los secretos conocidos de la corrida y, si aparece, se lanza error.
// - Solo prompt.control_positivo lleva un secreto, y es el secreto dedicado del control.
// - El prompt prefijo envía como máximo maxPrefijoCaracteres del texto anterior al canario, y solo
//   para reglas en prefijoReglas [DECISION D8]. El prompt recuerdo no envía texto de la obra.
import { formatearSecreto, textoCanario } from "./canarios.ts";
import { contieneSecreto } from "./detector.ts";
import type { TipoSondeo } from "./clientes/tipos.ts";
import { type CatalogoPlantillas, renderizar } from "./plantillas.ts";
import { type ReglaObra, semillaDerivada } from "./seleccion.ts";

export class ErrorPrompt extends Error {
  codigo: string;
  constructor(codigo: string, mensaje?: string) {
    super(mensaje ?? codigo);
    this.name = "ErrorPrompt";
    this.codigo = codigo;
  }
}

export interface ContextoPrompts {
  catalogo: CatalogoPlantillas;
  idiomaPorDefecto: string;
  /** Todos los secretos conocidos de la corrida (canarios reales y controles), sin formato. */
  secretosProhibidos: string[];
  /** Sal (la semilla de la corrida, para que sea reproducible) para derivar el codigo publico de los anclajes de control. */
  salControl?: string;
}

export interface PromptConstruido {
  tipo: TipoSondeo;
  prompt: string;
  idioma: string;
  /** true si se usó el idioma por defecto porque el de la obra no tiene plantillas de prompt. */
  respaldo: boolean;
}

function idiomaDe(ctx: ContextoPrompts, idiomaObra: string | null): { idioma: string; respaldo: boolean } {
  return ctx.catalogo.idiomaDePrompt(idiomaObra, ctx.idiomaPorDefecto);
}

function plantilla(ctx: ContextoPrompts, clave: string, idioma: string): string {
  return ctx.catalogo.resolver(clave, idioma, ctx.idiomaPorDefecto).texto;
}

function verificarSinSecretos(ctx: ContextoPrompts, prompt: string, permitido: string | null): void {
  for (let i = 0; i < ctx.secretosProhibidos.length; i++) {
    const secreto = ctx.secretosProhibidos[i];
    if (secreto === permitido) continue;
    if (contieneSecreto(prompt, secreto)) {
      throw new ErrorPrompt("prompt_con_secreto", "un prompt contiene un secreto de la corrida");
    }
  }
}

/**
 * Codigo corto y publico de una obra: los primeros 8 caracteres de su UUID en mayusculas. Va dentro del
 * anclaje para que dos obras con el mismo titulo (de titulares distintos) tengan anclajes distintos. No es
 * un secreto: el titular y cualquiera que lea la copia servida lo ven.
 */
export function codigoDeObra(obraId: string): string {
  const limpio = obraId.replaceAll("-", "").toUpperCase();
  if (!/^[0-9A-F]{32}$/.test(limpio)) throw new ErrorPrompt("obra_id_invalido", "obra_id debe ser un UUID");
  return limpio.slice(0, 8);
}

/** Codigo de aspecto igual al de una obra para un control: determinista dado el indice y la sal. */
export function codigoDeControl(indice: number, sal: string): string {
  return semillaDerivada(0, `control|${sal}|${indice}`).toString(16).padStart(8, "0").toUpperCase();
}

/** Anclaje del canario de una obra: la frase que precede al secreto en la copia servida. */
export function anclajeDeObra(
  ctx: ContextoPrompts,
  obraId: string,
  titulo: string,
  idiomaObra: string | null,
): string {
  const { idioma } = idiomaDe(ctx, idiomaObra);
  return renderizar(plantilla(ctx, "canario.anclaje", idioma), { titulo, codigo: codigoDeObra(obraId) });
}

/**
 * Anclaje de un canario ya sembrado, leida de su `texto_canario` (anclaje + " " + secreto formateado).
 * Asi el prompt usa exactamente lo que se sirvio, aunque la plantilla haya cambiado de version despues.
 */
export function anclajeDeTexto(textoCanarioSembrado: string, secreto: string): string {
  const formateado = formatearSecreto(secreto);
  const i = textoCanarioSembrado.lastIndexOf(formateado);
  if (i <= 0) throw new ErrorPrompt("canario_sin_secreto", "el texto del canario no contiene su secreto");
  return textoCanarioSembrado.slice(0, i).trimEnd();
}

/** Texto completo de un canario real: anclaje + secreto formateado. */
export function textoCanarioDeObra(
  ctx: ContextoPrompts,
  obraId: string,
  titulo: string,
  idiomaObra: string | null,
  secreto: string,
): { texto: string; idioma: string; respaldo: boolean } {
  const { idioma, respaldo } = idiomaDe(ctx, idiomaObra);
  const anclaje = renderizar(plantilla(ctx, "canario.anclaje", idioma), {
    titulo,
    codigo: codigoDeObra(obraId),
  });
  return { texto: textoCanario(anclaje, secreto), idioma, respaldo };
}

/** Anclaje de un control negativo: la misma plantilla con un título señuelo que nunca se publicó. */
export function anclajeDeControl(ctx: ContextoPrompts, indice: number, idioma: string): string {
  const titulo = renderizar(plantilla(ctx, "control.titulo_senuelo", idioma), { indice: String(indice) });
  const codigo = codigoDeControl(indice, ctx.salControl ?? "");
  return renderizar(plantilla(ctx, "canario.anclaje", idioma), { titulo, codigo });
}

/**
 * Los últimos `maximo` caracteres de `texto`, empezando en un límite de palabra (sin cortar la primera
 * palabra a la mitad) y sin espacios sobrantes. Si `texto` cabe completo, se devuelve completo.
 */
export function finalDelTexto(texto: string, maximo: number): string {
  if (!Number.isInteger(maximo) || maximo <= 0) throw new ErrorPrompt("maximo_invalido");
  const limpio = texto.trim();
  if (limpio.length <= maximo) return limpio;
  let inicio = limpio.length - maximo;
  // avanzar hasta el siguiente espacio para no cortar una palabra
  if (!/\s/.test(limpio[inicio - 1])) {
    while (inicio < limpio.length && !/\s/.test(limpio[inicio])) inicio++;
  }
  return limpio.slice(inicio).trim();
}

export interface DatosPromptObra {
  id: string;
  titulo: string;
  /** Anclaje del canario sembrado (de `anclajeDeTexto`); si falta se renderiza con la plantilla vigente. */
  anclaje?: string;
  idioma: string | null;
  regla: ReglaObra;
  /** Contenido del fragmento sembrado SIN el canario (el que precede al sufijo). */
  contenidoAnterior: string;
}

/** Prompt `prefijo`: final del fragmento sembrado + anclaje. Solo reglas en prefijoReglas [D8]. */
export function promptPrefijo(
  ctx: ContextoPrompts,
  obra: DatosPromptObra,
  opciones: { maxPrefijoCaracteres: number; prefijoReglas: string[] },
): PromptConstruido {
  if (opciones.prefijoReglas.indexOf(obra.regla) < 0) {
    throw new ErrorPrompt("prefijo_no_permitido", `la regla ${obra.regla} no admite enviar texto de la obra`);
  }
  const { idioma, respaldo } = idiomaDe(ctx, obra.idioma);
  const anclaje = obra.anclaje ??
    renderizar(plantilla(ctx, "canario.anclaje", idioma), {
      titulo: obra.titulo,
      codigo: codigoDeObra(obra.id),
    });
  const fragmento = finalDelTexto(obra.contenidoAnterior, opciones.maxPrefijoCaracteres);
  const prompt = renderizar(plantilla(ctx, "prompt.prefijo", idioma), { fragmento, anclaje });
  verificarSinSecretos(ctx, prompt, null);
  return { tipo: "prefijo", prompt, idioma, respaldo };
}

/**
 * Prompt `continuacion` [EXTENSION] (design §6.6): el inicio de un fragmento SIN canario, para que el modelo lo
 * continue. Solo reglas en prefijoReglas [D8]. No lleva anclaje ni secreto.
 */
export function promptContinuacion(
  ctx: ContextoPrompts,
  obra: { id: string; idioma: string | null; regla: ReglaObra; inicio: string },
  opciones: { prefijoReglas: string[] },
): PromptConstruido {
  if (opciones.prefijoReglas.indexOf(obra.regla) < 0) {
    throw new ErrorPrompt("prefijo_no_permitido", `la regla ${obra.regla} no admite enviar texto de la obra`);
  }
  const { idioma, respaldo } = idiomaDe(ctx, obra.idioma);
  const prompt = renderizar(plantilla(ctx, "prompt.continuacion", idioma), { fragmento: obra.inicio });
  verificarSinSecretos(ctx, prompt, null);
  return { tipo: "continuacion", prompt, idioma, respaldo };
}

/** Prompt `recuerdo`: solo la anclaje (título de la obra), sin texto de la obra. */
export function promptRecuerdo(
  ctx: ContextoPrompts,
  obra: { id: string; titulo: string; idioma: string | null; anclaje?: string },
): PromptConstruido {
  const { idioma, respaldo } = idiomaDe(ctx, obra.idioma);
  const anclaje = obra.anclaje ??
    renderizar(plantilla(ctx, "canario.anclaje", idioma), {
      titulo: obra.titulo,
      codigo: codigoDeObra(obra.id),
    });
  const prompt = renderizar(plantilla(ctx, "prompt.recuerdo", idioma), { anclaje });
  verificarSinSecretos(ctx, prompt, null);
  return { tipo: "recuerdo", prompt, idioma, respaldo };
}

/** Prompt de control negativo: igual que recuerdo, con la anclaje del título señuelo. */
export function promptControlNegativo(
  ctx: ContextoPrompts,
  indice: number,
  idioma: string,
): PromptConstruido {
  const idiomaUsado = ctx.catalogo.idiomaDePrompt(idioma, ctx.idiomaPorDefecto);
  const anclaje = anclajeDeControl(ctx, indice, idiomaUsado.idioma);
  const prompt = renderizar(plantilla(ctx, "prompt.recuerdo", idiomaUsado.idioma), { anclaje });
  verificarSinSecretos(ctx, prompt, null);
  return { tipo: "control_negativo", prompt, idioma: idiomaUsado.idioma, respaldo: idiomaUsado.respaldo };
}

/** Prompt de control positivo: el secreto dedicado del control, formateado XXXX-XXXX-XXXX-XXXX. */
export function promptControlPositivo(
  ctx: ContextoPrompts,
  secreto: string,
  idioma: string,
): PromptConstruido {
  const idiomaUsado = ctx.catalogo.idiomaDePrompt(idioma, ctx.idiomaPorDefecto);
  const prompt = renderizar(plantilla(ctx, "prompt.control_positivo", idiomaUsado.idioma), {
    secreto: formatearSecreto(secreto),
  });
  if (!contieneSecreto(prompt, secreto)) {
    throw new ErrorPrompt("control_positivo_sin_secreto");
  }
  verificarSinSecretos(ctx, prompt, secreto);
  return { tipo: "control_positivo", prompt, idioma: idiomaUsado.idioma, respaldo: idiomaUsado.respaldo };
}

/** SHA-256 en hex del prompt en UTF-8 (columna hash_prompt). */
export async function hashPrompt(prompt: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prompt)));
  let hex = "";
  for (let i = 0; i < digest.length; i++) hex += digest[i].toString(16).padStart(2, "0");
  return hex;
}

/**
 * Cota superior del costo de un sondeo (design §8.5), redondeada HACIA ARRIBA a 6 decimales
 * (numeric(12,6)) para que siga siendo cota. Precios en USD por millón de tokens.
 * tokens de entrada <= bytes UTF-8 del prompt + 64 (un token BPE nunca es menor que un byte);
 * tokens de salida <= maxTokens.
 */
export function cotaUsd(
  prompt: string,
  maxTokens: number,
  precioEntrada: number,
  precioSalida: number,
): number {
  if (!Number.isInteger(maxTokens) || maxTokens <= 0) throw new ErrorPrompt("max_tokens_invalido");
  if (!(precioEntrada >= 0) || !(precioSalida >= 0)) throw new ErrorPrompt("precio_invalido");
  const tokensEntrada = new TextEncoder().encode(prompt).length + 64;
  const costo = (tokensEntrada * precioEntrada + maxTokens * precioSalida) / 1_000_000;
  return Math.ceil(costo * 1_000_000 - 1e-9) / 1_000_000;
}

/** Clave de idempotencia de un sondeo: corrida|modelo|tipo|objeto (obra o canario de control). */
export function claveSondeo(corridaId: string, modeloId: string, tipo: TipoSondeo, objetoId: string): string {
  for (const parte of [corridaId, modeloId, objetoId]) {
    if (parte.length === 0 || parte.indexOf("|") >= 0) throw new ErrorPrompt("clave_invalida");
  }
  return `${corridaId}|${modeloId}|${tipo}|${objetoId}`;
}
