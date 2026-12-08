// Adaptador para la API de Gemini (POST {url_base}/models/{id}:generateContent).
// La llave va en la cabecera x-goog-api-key, no en la URL. Temperatura 0, sin herramientas.
// `clave` y `tipo` de la peticion nunca viajan al proveedor.

import {
  type DepsCliente,
  type DepsResueltas,
  enteroONulo,
  esObjeto,
  type FilaModeloReal,
  leerLlave,
  publicarJson,
  resolverDeps,
  resolverUrlBase,
  textoONulo,
} from "./http.ts";
import { type ClienteModelo, ErrorModelo, type PeticionModelo, type RespuestaModelo } from "./tipos.ts";

export const URL_BASE_GEMINI = "https://generativelanguage.googleapis.com/v1beta";

export class ClienteGemini implements ClienteModelo {
  private idModelo: string;
  private urlBase: string;
  private llave: string;
  private deps: DepsResueltas;

  constructor(fila: FilaModeloReal, deps?: DepsCliente) {
    this.deps = resolverDeps(deps);
    this.idModelo = fila.id_modelo;
    this.urlBase = resolverUrlBase(fila, URL_BASE_GEMINI);
    this.llave = leerLlave(fila, this.deps);
  }

  async completar(peticion: PeticionModelo): Promise<RespuestaModelo> {
    const cuerpo = {
      contents: [{ role: "user", parts: [{ text: peticion.prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: peticion.maxTokens },
    };
    const { json, latenciaMs } = await publicarJson(
      `${this.urlBase}/models/${encodeURIComponent(this.idModelo)}:generateContent`,
      { "x-goog-api-key": this.llave },
      cuerpo,
      peticion,
      this.deps,
    );

    if (!esObjeto(json) || !Array.isArray(json.candidates) || json.candidates.length === 0) {
      throw new ErrorModelo("formato", "respuesta sin candidates");
    }
    const candidato = json.candidates[0];
    if (!esObjeto(candidato)) {
      throw new ErrorModelo("formato", "candidato invalido");
    }
    let texto = "";
    if (esObjeto(candidato.content) && Array.isArray(candidato.content.parts)) {
      const partes = candidato.content.parts;
      for (let i = 0; i < partes.length; i++) {
        const parte = partes[i];
        if (esObjeto(parte) && typeof parte.text === "string") {
          texto += parte.text;
        }
      }
    } else if (candidato.finishReason === undefined) {
      throw new ErrorModelo("formato", "candidato sin content");
    }
    const uso = esObjeto(json.usageMetadata) ? json.usageMetadata : {};
    return {
      texto,
      idModeloRespuesta: textoONulo(json.modelVersion),
      tokensEntrada: enteroONulo(uso.promptTokenCount),
      tokensSalida: enteroONulo(uso.candidatesTokenCount),
      latenciaMs,
    };
  }
}
