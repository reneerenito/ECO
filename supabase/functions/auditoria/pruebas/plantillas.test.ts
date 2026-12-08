import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  CatalogoPlantillas,
  CLAVES_PROMPT,
  CLAVES_REQUERIDAS,
  ErrorPlantilla,
  type FilaPlantilla,
  marcadoresDe,
  renderizar,
} from "../plantillas.ts";

function filasDe(idioma: string, claves: string[], version = 1): FilaPlantilla[] {
  const filas: FilaPlantilla[] = [];
  for (let i = 0; i < claves.length; i++) {
    filas.push({ clave: claves[i], idioma, version, texto: `${idioma}:${claves[i]} {titulo}` });
  }
  return filas;
}

Deno.test("hay 21 claves requeridas, sin repetir, incluidos los 7 limites", () => {
  assertEquals(CLAVES_REQUERIDAS.length, 21);
  assertEquals(new Set(CLAVES_REQUERIDAS).size, 21);
  for (let i = 1; i <= 7; i++) {
    assert(CLAVES_REQUERIDAS.includes(`limite.${i}`));
  }
  assertEquals(CLAVES_PROMPT.length, 5);
});

Deno.test("renderizar sustituye marcadores, ignora sobrantes y deja llaves sueltas", () => {
  assertEquals(renderizar("Hola {nombre}, {nombre}!", { nombre: "Ana", sobrante: "x" }), "Hola Ana, Ana!");
  assertEquals(renderizar("sin marcadores", {}), "sin marcadores");
  assertEquals(
    renderizar('json {"a": 1} y { espacio } y {Mayus}', {}),
    'json {"a": 1} y { espacio } y {Mayus}',
  );
  assertEquals(renderizar("abre { sin cierre", {}), "abre { sin cierre");
});

Deno.test("renderizar: marcador sin valor lanza y un valor con llaves no se reexpande", () => {
  const e = assertThrows(() => renderizar("{titulo} {otro}", { titulo: "x" }), ErrorPlantilla);
  assertEquals(e.codigo, "marcador_faltante");
  assertEquals(e.detalle, ["otro"]);
  assertEquals(renderizar("{a}", { a: "{b}", b: "no" }), "{b}");
  assertThrows(() => renderizar("{constructor}", {}), ErrorPlantilla);
});

Deno.test("marcadoresDe lista nombres sin repetir", () => {
  assertEquals(marcadoresDe("{a} {b} {a} {A} { c }"), ["a", "b"]);
});

Deno.test("comprobacion de claves al arrancar: idioma completo pasa, incompleto lanza con la lista", () => {
  const completo = new CatalogoPlantillas([
    ...filasDe("es", CLAVES_REQUERIDAS),
    ...filasDe("en", CLAVES_REQUERIDAS),
  ]);
  assertEquals(completo.clavesFaltantes("es"), []);
  assertEquals(completo.clavesFaltantes("en"), []);
  completo.verificarIdiomaPorDefecto("es");

  const clavesIncompletas: string[] = [];
  for (const clave of CLAVES_REQUERIDAS) {
    if (clave !== "limite.7" && clave !== "correo.baja") {
      clavesIncompletas.push(clave);
    }
  }
  const incompleto = new CatalogoPlantillas(filasDe("es", clavesIncompletas));
  assertEquals(incompleto.clavesFaltantes("es"), ["limite.7", "correo.baja"]);
  const e = assertThrows(() => incompleto.verificarIdiomaPorDefecto("es"), ErrorPlantilla);
  assertEquals(e.codigo, "idioma_por_defecto_incompleto");
  assertEquals(e.detalle, ["limite.7", "correo.baja"]);
  assertEquals(incompleto.clavesFaltantes("fr").length, 21);
});

Deno.test("se usa la version activa mas alta por clave e idioma", () => {
  const cat = new CatalogoPlantillas([
    { clave: "correo.asunto", idioma: "es", version: 1, texto: "v1" },
    { clave: "correo.asunto", idioma: "es", version: 3, texto: "v3" },
    { clave: "correo.asunto", idioma: "es", version: 2, texto: "v2" },
  ]);
  const r = cat.resolver("correo.asunto", "es", "es");
  assertEquals(r.texto, "v3");
  assertEquals(r.version, 3);
  assertEquals(cat.versionesUsadas("es"), ["correo.asunto@es:3"]);
  assertEquals(cat.versionesUsadas("en"), []);
});

Deno.test("respaldo de idioma por clave", () => {
  const cat = new CatalogoPlantillas([
    ...filasDe("es", CLAVES_REQUERIDAS),
    ...filasDe("en", ["correo.asunto"]),
  ]);
  const propia = cat.resolver("correo.asunto", "en", "es");
  assertEquals([propia.idioma, propia.respaldo], ["en", false]);
  const respaldo = cat.resolver("correo.cuerpo", "en", "es");
  assertEquals([respaldo.idioma, respaldo.respaldo], ["es", true]);
  const e = assertThrows(() => cat.resolver("no.existe", "en", "es"), ErrorPlantilla);
  assertEquals(e.codigo, "clave_inexistente");
});

Deno.test("idioma del sondeo: el de la obra si tiene claves de prompt, si no el defecto con respaldo", () => {
  const cat = new CatalogoPlantillas([
    ...filasDe("es", CLAVES_REQUERIDAS),
    ...filasDe("en", CLAVES_PROMPT),
    ...filasDe("pt", ["prompt.recuerdo"]),
  ]);
  assertEquals(cat.idiomaDePrompt("en", "es"), { idioma: "en", respaldo: false });
  assertEquals(cat.idiomaDePrompt("es", "es"), { idioma: "es", respaldo: false });
  assertEquals(cat.idiomaDePrompt("pt", "es"), { idioma: "es", respaldo: true });
  assertEquals(cat.idiomaDePrompt("fr", "es"), { idioma: "es", respaldo: true });
  assertEquals(cat.idiomaDePrompt(null, "es"), { idioma: "es", respaldo: true });
});
