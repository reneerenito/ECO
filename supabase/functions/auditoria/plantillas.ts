// Plantillas por idioma (design §15). Solo renderiza y valida claves a partir de datos recibidos:
// no lee la base de datos. Quien llama pasa las filas de `auditoria_plantillas`.

export interface FilaPlantilla {
  clave: string;
  idioma: string;
  version: number;
  texto: string;
}

export const CLAVES_PROMPT = [
  "canario.anclaje",
  "control.titulo_senuelo",
  "prompt.prefijo",
  "prompt.recuerdo",
  "prompt.control_positivo",
];

export const CLAVES_LIMITE = [
  "limite.1",
  "limite.2",
  "limite.3",
  "limite.4",
  "limite.5",
  "limite.6",
  "limite.7",
];

/** Claves requeridas por idioma (design §15): 21 en total. */
export const CLAVES_REQUERIDAS: string[] = CLAVES_PROMPT.concat(
  [
    "informe.resumen.sin_hallazgos",
    "informe.resumen.hallazgos",
    "informe.resumen.inactiva",
    "informe.resumen.sin_obras",
    "informe.rotulo.simulacion",
  ],
  CLAVES_LIMITE,
  ["correo.asunto", "correo.cuerpo", "correo.baja", "nota.publicado"],
);

export class ErrorPlantilla extends Error {
  codigo: string;
  detalle: string[];

  constructor(codigo: string, detalle: string[] = []) {
    super(detalle.length > 0 ? `${codigo}: ${detalle.join(", ")}` : codigo);
    this.name = "ErrorPlantilla";
    this.codigo = codigo;
    this.detalle = detalle;
  }
}

export interface PlantillaResuelta {
  texto: string;
  idioma: string;
  version: number;
  /** true si se uso el idioma por defecto en lugar del pedido. */
  respaldo: boolean;
}

/** Catalogo en memoria: por idioma y clave, la version activa mas alta. */
export class CatalogoPlantillas {
  private porIdioma: Map<string, Map<string, FilaPlantilla>> = new Map();

  constructor(filas: FilaPlantilla[]) {
    for (let i = 0; i < filas.length; i++) {
      const fila = filas[i];
      let claves = this.porIdioma.get(fila.idioma);
      if (!claves) {
        claves = new Map();
        this.porIdioma.set(fila.idioma, claves);
      }
      const actual = claves.get(fila.clave);
      if (!actual || fila.version > actual.version) {
        claves.set(fila.clave, fila);
      }
    }
  }

  obtener(clave: string, idioma: string): FilaPlantilla | null {
    const fila = this.porIdioma.get(idioma)?.get(clave);
    return fila ?? null;
  }

  /** Claves requeridas que faltan en el idioma, en el orden de CLAVES_REQUERIDAS. */
  clavesFaltantes(idioma: string, requeridas: string[] = CLAVES_REQUERIDAS): string[] {
    const faltantes: string[] = [];
    for (let i = 0; i < requeridas.length; i++) {
      if (this.obtener(requeridas[i], idioma) === null) {
        faltantes.push(requeridas[i]);
      }
    }
    return faltantes;
  }

  /** Comprobacion de arranque: el idioma por defecto debe tener todas las claves. */
  verificarIdiomaPorDefecto(idiomaPorDefecto: string): void {
    const faltantes = this.clavesFaltantes(idiomaPorDefecto);
    if (faltantes.length > 0) {
      throw new ErrorPlantilla("idioma_por_defecto_incompleto", faltantes);
    }
  }

  /**
   * Idioma del sondeo: el de la obra si tiene todas las claves de prompt; si no, el defecto
   * con `respaldo = true`.
   */
  idiomaDePrompt(idiomaObra: string | null, idiomaPorDefecto: string): { idioma: string; respaldo: boolean } {
    if (idiomaObra !== null && this.clavesFaltantes(idiomaObra, CLAVES_PROMPT).length === 0) {
      return { idioma: idiomaObra, respaldo: false };
    }
    return { idioma: idiomaPorDefecto, respaldo: idiomaObra !== idiomaPorDefecto };
  }

  /** Version activa de una clave en el idioma pedido, o en el defecto si falta. */
  resolver(clave: string, idioma: string, idiomaPorDefecto: string): PlantillaResuelta {
    const propia = this.obtener(clave, idioma);
    if (propia !== null) {
      return { texto: propia.texto, idioma, version: propia.version, respaldo: false };
    }
    const base = this.obtener(clave, idiomaPorDefecto);
    if (base !== null) {
      return { texto: base.texto, idioma: idiomaPorDefecto, version: base.version, respaldo: true };
    }
    throw new ErrorPlantilla("clave_inexistente", [clave]);
  }

  /** Version activa por clave de un idioma, ordenada, para el hash de configuracion. */
  versionesUsadas(idioma: string): string[] {
    const claves = this.porIdioma.get(idioma);
    const salida: string[] = [];
    if (!claves) {
      return salida;
    }
    for (const [clave, fila] of claves) {
      salida.push(`${clave}@${idioma}:${fila.version}`);
    }
    salida.sort();
    return salida;
  }
}

const PATRON_MARCADOR = /^[a-z_][a-z0-9_]*$/;

/** Nombres de marcadores `{nombre}` de un texto, sin repetir, en orden de aparicion. */
export function marcadoresDe(texto: string): string[] {
  const nombres: string[] = [];
  let i = 0;
  while (i < texto.length) {
    if (texto[i] === "{") {
      const cierre = texto.indexOf("}", i + 1);
      if (cierre < 0) {
        break;
      }
      const nombre = texto.slice(i + 1, cierre);
      if (PATRON_MARCADOR.test(nombre)) {
        if (nombres.indexOf(nombre) < 0) {
          nombres.push(nombre);
        }
        i = cierre + 1;
        continue;
      }
    }
    i++;
  }
  return nombres;
}

/**
 * Sustituye `{nombre}` por valores[nombre] en una sola pasada: un valor que contiene `{otro}` no se
 * vuelve a expandir. Un marcador sin valor lanza `marcador_faltante`. Valores sobrantes se ignoran.
 * Una llave que no forma un marcador valido se deja tal cual.
 */
export function renderizar(texto: string, valores: Record<string, string>): string {
  let salida = "";
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === "{") {
      const cierre = texto.indexOf("}", i + 1);
      if (cierre > 0) {
        const nombre = texto.slice(i + 1, cierre);
        if (PATRON_MARCADOR.test(nombre)) {
          if (!Object.prototype.hasOwnProperty.call(valores, nombre)) {
            throw new ErrorPlantilla("marcador_faltante", [nombre]);
          }
          salida += valores[nombre];
          i = cierre + 1;
          continue;
        }
      }
    }
    salida += c;
    i++;
  }
  return salida;
}
