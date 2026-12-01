// Divide un texto en fragmentos consultables.
// Respeta párrafos; si un párrafo es muy largo lo corta por oraciones y,
// en último caso, por palabras. Añade un pequeño solape entre fragmentos
// para no perder contexto en los cortes.

export interface OpcionesFragmentar {
  maxCaracteres?: number; // tamaño máximo de un fragmento
  solape?: number; // caracteres del final del fragmento anterior que se repiten
  minCaracteres?: number; // un último fragmento más corto que esto se une al anterior
}

export function normalizarTexto(texto: string): string {
  return texto
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .split("\n").map((l) => l.trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cortarPorPalabras(texto: string, max: number): string[] {
  const partes: string[] = [];
  let actual = "";
  for (const palabra of texto.split(" ")) {
    if (palabra.length > max) { // palabra absurda (URL enorme, base64…)
      if (actual) partes.push(actual);
      for (let i = 0; i < palabra.length; i += max) partes.push(palabra.slice(i, i + max));
      actual = "";
      continue;
    }
    const candidato = actual ? `${actual} ${palabra}` : palabra;
    if (candidato.length > max) {
      partes.push(actual);
      actual = palabra;
    } else {
      actual = candidato;
    }
  }
  if (actual) partes.push(actual);
  return partes;
}

function unidades(parrafo: string, max: number): string[] {
  if (parrafo.length <= max) return [parrafo];
  const oraciones = parrafo.split(/(?<=[.!?…])\s+/);
  return oraciones.flatMap((o) => (o.length <= max ? [o] : cortarPorPalabras(o, max)));
}

function colaDe(texto: string, solape: number): string {
  if (solape <= 0 || texto.length <= solape) return "";
  const cola = texto.slice(-solape);
  const espacio = cola.indexOf(" ");
  return espacio >= 0 ? cola.slice(espacio + 1) : cola;
}

export function fragmentar(texto: string, opciones: OpcionesFragmentar = {}): string[] {
  const max = opciones.maxCaracteres ?? 1000;
  const solape = Math.min(opciones.solape ?? 150, Math.floor(max / 4));
  const min = opciones.minCaracteres ?? 200;

  const limpio = normalizarTexto(texto);
  if (!limpio) return [];

  // Cada pieza sabe si abre un párrafo nuevo (se une con línea en blanco)
  // o es la continuación de uno largo (se une con un espacio).
  const piezas = limpio.split(/\n\s*\n/).flatMap((p) =>
    unidades(p, max).map((texto, i) => ({ texto, nuevoParrafo: i === 0 }))
  );
  const fragmentos: string[] = [];
  let actual = ""; // fragmento en construcción (puede empezar con el solape)
  let propio = ""; // lo mismo, sin el solape
  let sepInicial = "\n\n"; // cómo se uniría `propio` al fragmento anterior

  for (const { texto: pieza, nuevoParrafo } of piezas) {
    const separador = nuevoParrafo ? "\n\n" : " ";
    if (!actual) {
      actual = propio = pieza;
      sepInicial = separador;
      continue;
    }
    if ((actual + separador + pieza).length <= max) {
      actual += separador + pieza;
      propio += separador + pieza;
      continue;
    }
    fragmentos.push(actual);
    const cola = colaDe(actual, solape);
    actual = cola && (cola.length + 1 + pieza.length) <= max ? `${cola} ${pieza}` : pieza;
    propio = pieza;
    sepInicial = separador;
  }

  // Un último fragmento muy corto se une al anterior (sin repetir el solape).
  if (actual) {
    const anterior = fragmentos[fragmentos.length - 1];
    if (anterior !== undefined && propio.length < min &&
        (anterior + sepInicial + propio).length <= max * 1.2) {
      fragmentos[fragmentos.length - 1] = anterior + sepInicial + propio;
    } else {
      fragmentos.push(actual);
    }
  }
  return fragmentos.map((f) => f.trim()).filter(Boolean);
}
