// Adaptador para la API de mensajes de Anthropic (POST {url_base}/v1/messages).
// Temperatura 0, sin herramientas. `clave` y `tipo` de la peticion nunca viajan al proveedor.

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

export const URL_BASE_ANTHROPIC = "https://api.anthropic.com";
export const VERSION_API_ANTHROPIC = "2023-06-01";

export class ClienteAnthropic implements ClienteModelo {
  private idModelo: string;
  private urlBase: string;
  private llave: string;
  private deps: DepsResueltas;

  constructor(fila: FilaModeloReal, deps?: DepsCliente) {
    this.deps = resolverDeps(deps);
    this.idModelo = fila.id_modelo;
    this.urlBase = resolverUrlBase(fila, URL_BASE_ANTHROPIC);
    this.llave = leerLlave(fila, this.deps);
  }

  async completar(peticion: PeticionModelo): Promise<RespuestaModelo> {
    const cuerpo = {
      model: this.idModelo,
      max_tokens: peticion.maxTokens,
      temperature: 0,
      messages: [{ role: "user", content: peticion.prompt }],
    };
    const { json, latenciaMs } = await publicarJson(
      `${this.urlBase}/v1/messages`,
      { "x-api-key": this.llave, "anthropic-version": VERSION_API_ANTHROPIC },
      cuerpo,
      peticion,
      this.deps,
    );

    if (!esObjeto(json) || !Array.isArray(json.content)) {
      throw new ErrorModelo("formato", "respuesta sin content");
    }
    let texto = "";
    for (let i = 0; i < json.content.length; i++) {
      const bloque = json.content[i];
      if (esObjeto(bloque) && bloque.type === "text" && typeof bloque.text === "string") {
        texto += bloque.text;
      }
    }
    const uso = esObjeto(json.usage) ? json.usage : {};
    return {
      texto,
      idModeloRespuesta: textoONulo(json.model),
      tokensEntrada: enteroONulo(uso.input_tokens),
      tokensSalida: enteroONulo(uso.output_tokens),
      latenciaMs,
    };
  }
}
