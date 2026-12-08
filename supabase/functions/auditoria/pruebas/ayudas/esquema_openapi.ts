// Validador minimo de esquemas OpenAPI 3.0 para las pruebas de contrato (T30; R8.8, R21.10).
// Cubre lo que usa docs/openapi.yaml: type, required, properties, items, enum, nullable, format (uuid, date-time),
// pattern, minimum, maximum y $ref locales. En modo estricto, una propiedad que el esquema no declara es un fallo:
// asi una respuesta no puede crecer sin que se actualice el contrato.
import { parse } from "@std/yaml";

export type Esquema = Record<string, unknown>;

const RUTA_OPENAPI = new URL("../../../../../docs/openapi.yaml", import.meta.url);
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATRON_FECHA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export async function cargarOpenapi(): Promise<Esquema> {
  return parse(await Deno.readTextFile(RUTA_OPENAPI)) as Esquema;
}

export function esquemaDe(documento: Esquema, nombre: string): Esquema {
  const componentes = documento.components as Esquema;
  const esquemas = componentes.schemas as Record<string, Esquema>;
  const e = esquemas[nombre];
  if (e === undefined) throw new Error(`docs/openapi.yaml no define components.schemas.${nombre}`);
  return e;
}

function resolver(documento: Esquema, esquema: Esquema): Esquema {
  let actual = esquema;
  for (let saltos = 0; saltos < 10 && typeof actual.$ref === "string"; saltos++) {
    const ref = actual.$ref as string;
    if (!ref.startsWith("#/")) throw new Error(`$ref no local: ${ref}`);
    const partes = ref.slice(2).split("/");
    let nodo: unknown = documento;
    for (let i = 0; i < partes.length; i++) nodo = (nodo as Esquema)[partes[i]];
    if (nodo === undefined) throw new Error(`$ref sin destino: ${ref}`);
    actual = nodo as Esquema;
  }
  return actual;
}

function tipoDe(valor: unknown): string {
  if (valor === null) return "null";
  if (Array.isArray(valor)) return "array";
  if (typeof valor === "number") return Number.isInteger(valor) ? "integer" : "number";
  return typeof valor;
}

/** Devuelve la lista de fallos (vacia si el valor cumple el esquema). */
export function validar(
  documento: Esquema,
  esquemaCrudo: Esquema,
  valor: unknown,
  opciones: { estricto?: boolean } = {},
  ruta = "$",
): string[] {
  const fallos: string[] = [];
  const esquema = resolver(documento, esquemaCrudo);
  if (valor === null) {
    if (esquema.nullable !== true) fallos.push(`${ruta}: null no permitido`);
    return fallos;
  }
  const tipo = esquema.type as string | undefined;
  const real = tipoDe(valor);
  if (tipo !== undefined) {
    const compatible = tipo === real || (tipo === "number" && real === "integer");
    if (!compatible) {
      fallos.push(`${ruta}: se esperaba ${tipo} y llego ${real}`);
      return fallos;
    }
  }
  if (Array.isArray(esquema.enum)) {
    let esta = false;
    for (let i = 0; i < esquema.enum.length; i++) if (esquema.enum[i] === valor) esta = true;
    if (!esta) {
      fallos.push(`${ruta}: ${JSON.stringify(valor)} no esta en enum ${JSON.stringify(esquema.enum)}`);
    }
  }
  if (typeof valor === "string") {
    if (esquema.format === "uuid" && !PATRON_UUID.test(valor)) fallos.push(`${ruta}: no es uuid`);
    if (esquema.format === "date-time" && !PATRON_FECHA_HORA.test(valor)) {
      fallos.push(`${ruta}: no es date-time`);
    }
    if (typeof esquema.pattern === "string" && !new RegExp(esquema.pattern).test(valor)) {
      fallos.push(`${ruta}: no cumple el patron ${esquema.pattern}`);
    }
  }
  if (typeof valor === "number") {
    if (typeof esquema.minimum === "number" && valor < esquema.minimum) {
      fallos.push(`${ruta}: menor que minimum`);
    }
    if (typeof esquema.maximum === "number" && valor > esquema.maximum) {
      fallos.push(`${ruta}: mayor que maximum`);
    }
  }
  if (Array.isArray(valor) && esquema.items !== undefined) {
    for (let i = 0; i < valor.length; i++) {
      const sub = validar(documento, esquema.items as Esquema, valor[i], opciones, `${ruta}[${i}]`);
      for (let j = 0; j < sub.length; j++) fallos.push(sub[j]);
    }
  }
  if (real === "object") {
    const objeto = valor as Record<string, unknown>;
    const propiedades = (esquema.properties ?? {}) as Record<string, Esquema>;
    const requeridas = (esquema.required ?? []) as string[];
    for (let i = 0; i < requeridas.length; i++) {
      if (!(requeridas[i] in objeto)) fallos.push(`${ruta}: falta ${requeridas[i]}`);
    }
    const claves = Object.keys(objeto);
    for (let i = 0; i < claves.length; i++) {
      const clave = claves[i];
      const sub = propiedades[clave];
      if (sub === undefined) {
        if (opciones.estricto && esquema.properties !== undefined) {
          fallos.push(`${ruta}: la propiedad ${clave} no esta en el esquema`);
        }
        continue;
      }
      const internos = validar(documento, sub, objeto[clave], opciones, `${ruta}.${clave}`);
      for (let j = 0; j < internos.length; j++) fallos.push(internos[j]);
    }
  }
  return fallos;
}

/** Esquema de la respuesta `status` de GET /informe/v1/{creador} segun docs/openapi.yaml. */
export function esquemaRespuestaInforme(documento: Esquema, status: number): Esquema {
  const paths = documento.paths as Record<string, Esquema>;
  const get = (paths["/informe/v1/{creador}"] as Esquema).get as Esquema;
  const respuestas = get.responses as Record<string, Esquema>;
  const r = respuestas[String(status)];
  if (r === undefined) throw new Error(`openapi no declara la respuesta ${status} de /informe/v1/{creador}`);
  const resuelta = resolver(documento, r);
  const contenido = (resuelta.content as Record<string, Esquema>)["application/json"];
  return contenido.schema as Esquema;
}
