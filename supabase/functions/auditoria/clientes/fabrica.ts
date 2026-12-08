// Fabrica de clientes (design §8.2). Decide por `adaptador` y por el modo de la corrida.
// No usa red ni base de datos: recibe la fila del modelo ya leida.

import { type ClienteModelo, ErrorConfiguracion } from "./tipos.ts";
import { ClienteModeloMock, type ConfigMock } from "./mock.ts";

export { ErrorConfiguracion } from "./tipos.ts";

export type Adaptador = "openai_compatible" | "anthropic" | "gemini" | "mock" | "prueba";
export type ModoCorrida = "simulado" | "real";
export type Entorno = "desarrollo" | "pruebas" | "produccion";
export type AdaptadorReal = "openai_compatible" | "anthropic" | "gemini";

/** Subconjunto de las columnas de `auditoria_modelos` que usa la fabrica. */
export interface FilaModelo {
  adaptador: Adaptador;
  proveedor: string;
  id_modelo: string;
  url_base?: string | null;
  variable_llave?: string | null;
}

export interface OpcionesFabrica {
  /** Si falta, se lee ECO_ENTORNO (por defecto `desarrollo`). */
  entorno?: string;
  /** Cliente inyectado por el motor; solo se acepta con entorno `pruebas` y adaptador `prueba`. */
  clientePrueba?: ClienteModelo;
  /** Configuracion del mock para corridas simuladas. */
  configMock?: ConfigMock;
  /** Constructores de los adaptadores reales (T17). Sin ellos, el camino real no esta implementado. */
  constructoresReales?: Partial<Record<AdaptadorReal, (modelo: FilaModelo) => ClienteModelo>>;
}

function resolverEntorno(opciones: OpcionesFabrica): Entorno {
  const valor = opciones.entorno ?? Deno.env.get("ECO_ENTORNO") ?? "desarrollo";
  if (valor === "desarrollo" || valor === "pruebas" || valor === "produccion") {
    return valor;
  }
  throw new ErrorConfiguracion("entorno_invalido", `ECO_ENTORNO invalido: ${valor}`);
}

export function crearCliente(
  modelo: FilaModelo,
  corrida: { modo: ModoCorrida },
  opciones: OpcionesFabrica = {},
): ClienteModelo {
  const entorno = resolverEntorno(opciones);
  const modo = corrida.modo;
  if (modo !== "simulado" && modo !== "real") {
    throw new ErrorConfiguracion("modo_invalido", `modo invalido: ${modo}`);
  }

  switch (modelo.adaptador) {
    case "mock": {
      if (modo === "real") {
        throw new ErrorConfiguracion("mock_no_permitido_en_real");
      }
      if (!opciones.configMock) {
        throw new ErrorConfiguracion("mock_sin_configuracion");
      }
      return new ClienteModeloMock(opciones.configMock);
    }
    case "prueba": {
      if (entorno !== "pruebas" || !opciones.clientePrueba) {
        throw new ErrorConfiguracion("cliente_prueba_no_permitido");
      }
      return opciones.clientePrueba;
    }
    case "openai_compatible":
    case "anthropic":
    case "gemini": {
      if (modo === "simulado") {
        throw new ErrorConfiguracion("adaptador_real_en_simulado");
      }
      const constructor = opciones.constructoresReales?.[modelo.adaptador];
      if (!constructor) {
        throw new ErrorConfiguracion("adaptador_no_implementado");
      }
      return constructor(modelo);
    }
    default:
      throw new ErrorConfiguracion("adaptador_desconocido", `adaptador desconocido: ${modelo.adaptador}`);
  }
}
