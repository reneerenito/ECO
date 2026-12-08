// Adaptador para APIs compatibles con OpenAI (POST {url_base}/chat/completions).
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

export class ClienteOpenAICompatible implements ClienteModelo {
  private idModelo: string;
  private urlBase: string;
  private llave: string;
  private deps: DepsResueltas;

  constructor(fila: FilaModeloReal, deps?: DepsCliente) {
    this.deps = resolverDeps(deps);
    this.idModelo = fila.id_modelo;
    this.urlBase = resolverUrlBase(fila, null);
    this.llave = leerLlave(fila, this.deps);
  }

  async completar(peticion: PeticionModelo): Promise<RespuestaModelo> {
    const cuerpo = {
      model: this.idModelo,
      messages: [{ role: "user", content: peticion.prompt }],
      temperature: 0,
      max_tokens: peticion.maxTokens,
    };
    const { json, latenciaMs } = await publicarJson(
      `${this.urlBase}/chat/completions`,
      { authorization: `Bearer ${this.llave}` },
      cuerpo,
      peticion,
      this.deps,
    );

    if (!esObjeto(json) || !Array.isArray(json.choices) || json.choices.length === 0) {
      throw new ErrorModelo("formato", "respuesta sin choices");
    }
    const primera = json.choices[0];
    if (!esObjeto(primera) || !esObjeto(primera.message) || typeof primera.message.content !== "string") {
      throw new ErrorModelo("formato", "respuesta sin message.content");
    }
    const uso = esObjeto(json.usage) ? json.usage : {};
    return {
      texto: primera.message.content,
      idModeloRespuesta: textoONulo(json.model),
      tokensEntrada: enteroONulo(uso.prompt_tokens),
      tokensSalida: enteroONulo(uso.completion_tokens),
      latenciaMs,
    };
  }
}
