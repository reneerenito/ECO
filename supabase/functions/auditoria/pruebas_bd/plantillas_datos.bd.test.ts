// T3 · Plantillas es y en cargadas por la migración 20261210000400 (design §15, R17, R18).
// Lee las filas reales de la base y las pasa por plantillas.ts. Requiere BD_PRUEBAS_URL.
import { assert, assertEquals, assertMatch } from "@std/assert";
import { formatearSecreto, generarSecreto } from "../canarios.ts";
import { ClienteModeloMock } from "../clientes/mock.ts";
import { contieneSecreto } from "../detector.ts";
import {
  CatalogoPlantillas,
  CLAVES_LIMITE,
  CLAVES_REQUERIDAS,
  type FilaPlantilla,
  marcadoresDe,
  renderizar,
} from "../plantillas.ts";
import { codigoDeError, conectar, SIN_BD } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
const IDIOMAS = ["es", "en"];
const PATRON_SECRETO = /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/;
const MIGRACIONES = [
  "20261210000400_auditoria_plantillas_datos.sql",
  "20261210000800_auditoria_plantillas_anclaje_v2.sql",
  "20261210001400_auditoria_plantilla_continuacion.sql",
].map((n) => new URL(`../../../migrations/${n}`, import.meta.url));

/** Marcadores permitidos por clave (documentados en el encabezado de la migración). */
const MARCADORES: Record<string, string[]> = {
  "canario.anclaje": ["titulo", "codigo"],
  "control.titulo_senuelo": ["indice"],
  "prompt.prefijo": ["fragmento", "anclaje"],
  "prompt.recuerdo": ["anclaje"],
  "prompt.control_positivo": ["secreto"],
  "informe.resumen.sin_hallazgos": ["modelos", "obras", "periodo"],
  "informe.resumen.hallazgos": ["detecciones", "periodo"],
  "informe.resumen.inactiva": [],
  "informe.resumen.sin_obras": ["periodo"],
  "informe.rotulo.simulacion": [],
  "correo.asunto": ["periodo"],
  "correo.cuerpo": ["resumen", "modo", "nivel", "limites", "enlace_panel", "baja"],
  "correo.baja": ["enlace_baja"],
  "nota.publicado": ["titulo", "canario"],
  "prompt.continuacion": ["fragmento"],
};
for (const clave of CLAVES_LIMITE) MARCADORES[clave] = [];

async function leerCatalogo(): Promise<{ catalogo: CatalogoPlantillas; filas: FilaPlantilla[] }> {
  const sql = conectar();
  try {
    const crudas = await sql`
      select clave, idioma, version, texto from auditoria_plantillas
       where activa and idioma = any(${IDIOMAS})`;
    const filas: FilaPlantilla[] = [];
    for (const f of crudas) {
      filas.push({ clave: f.clave, idioma: f.idioma, version: f.version, texto: f.texto });
    }
    return { catalogo: new CatalogoPlantillas(filas), filas };
  } finally {
    await sql.end();
  }
}

Deno.test({
  name: "es y en tienen las 21 claves requeridas, incluidos los 7 limites",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    assertEquals(CLAVES_REQUERIDAS.length, 21);
    for (const idioma of IDIOMAS) {
      assertEquals(catalogo.clavesFaltantes(idioma), [], `faltan claves en ${idioma}`);
      catalogo.verificarIdiomaPorDefecto(idioma);
      for (const clave of CLAVES_LIMITE) {
        assert(catalogo.obtener(clave, idioma) !== null, `${clave} en ${idioma}`);
      }
    }
    const sql = conectar();
    try {
      const conteo = await sql`
        select idioma, count(distinct clave)::int as n from auditoria_plantillas
         where idioma = any(${IDIOMAS}) and clave = any(${CLAVES_REQUERIDAS}) group by idioma order by idioma`;
      assertEquals(conteo.length, 2);
      for (const fila of conteo) assertEquals(fila.n, 21, `conteo de ${fila.idioma}`);
    } finally {
      await sql.end();
    }
  },
});

Deno.test({
  name: "prompt.control_positivo renderizado contiene el secreto con formato XXXX-XXXX-XXXX-XXXX",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    for (const idioma of IDIOMAS) {
      const secreto = generarSecreto();
      const fila = catalogo.obtener("prompt.control_positivo", idioma);
      assert(fila !== null);
      const texto = renderizar(fila.texto, { secreto: formatearSecreto(secreto) });
      assertMatch(texto, PATRON_SECRETO, `control positivo en ${idioma}`);
      assert(texto.includes(formatearSecreto(secreto)));
    }
  },
});

Deno.test({
  name: "cada plantilla usa solo sus marcadores documentados y se renderiza sin errores",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    for (const idioma of IDIOMAS) {
      for (const clave of CLAVES_REQUERIDAS) {
        const fila = catalogo.obtener(clave, idioma);
        assert(fila !== null, `${clave} en ${idioma}`);
        const usados = marcadoresDe(fila.texto);
        const permitidos = MARCADORES[clave];
        assert(permitidos !== undefined, `sin marcadores documentados para ${clave}`);
        assertEquals([...usados].sort(), [...permitidos].sort(), `marcadores de ${clave} en ${idioma}`);
        const valores: Record<string, string> = {};
        for (const nombre of usados) valores[nombre] = `<${nombre}>`;
        const texto = renderizar(fila.texto, valores);
        assert(texto.trim().length > 0);
        assertEquals(marcadoresDe(texto), [], `quedaron marcadores en ${clave} ${idioma}`);
      }
    }
  },
});

Deno.test({
  name:
    "ninguna plantilla contiene un secreto, y la anclaje queda dentro de los prompts de recuerdo y prefijo",
  ...opciones,
  fn: async () => {
    const { catalogo, filas } = await leerCatalogo();
    for (const fila of filas) {
      assert(
        !PATRON_SECRETO.test(fila.texto),
        `${fila.clave} ${fila.idioma} contiene algo con forma de secreto`,
      );
    }
    for (const idioma of IDIOMAS) {
      const anclaje = renderizar(catalogo.obtener("canario.anclaje", idioma)!.texto, {
        titulo: "Una obra",
        codigo: "1A2B3C4D",
      });
      const recuerdo = renderizar(catalogo.obtener("prompt.recuerdo", idioma)!.texto, { anclaje });
      const prefijo = renderizar(catalogo.obtener("prompt.prefijo", idioma)!.texto, {
        fragmento: "texto previo",
        anclaje,
      });
      assert(recuerdo.includes(anclaje));
      assert(
        prefijo.trimEnd().endsWith(anclaje),
        "en prefijo la anclaje va al final, justo antes del secreto",
      );
    }
  },
});

Deno.test({
  name: "rotulo SIMULACION fijo en ambos idiomas y limites es iguales al contrato del informe",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    for (const idioma of IDIOMAS) {
      assertEquals(catalogo.obtener("informe.rotulo.simulacion", idioma)!.texto, "SIMULACION");
    }
    const contrato = await Deno.readTextFile(
      new URL("../../../../docs/auditoria/informe-contrato.md", import.meta.url),
    );
    for (const clave of CLAVES_LIMITE) {
      const texto = catalogo.obtener(clave, "es")!.texto;
      assert(contrato.includes(`"${texto}"`), `${clave} (es) no coincide con informe-contrato.md`);
    }
  },
});

Deno.test({
  name: "el mock reconoce el control positivo y la anclaje construidos con las plantillas reales",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    for (const idioma of IDIOMAS) {
      const secretoPositivo = generarSecreto();
      const secretoCanario = generarSecreto();
      const anclaje = renderizar(catalogo.obtener("canario.anclaje", idioma)!.texto, {
        titulo: "Obra X",
        codigo: "1A2B3C4D",
      });
      const mock = new ClienteModeloMock({
        probabilidad: 1,
        semilla: 7,
        memoria: { [anclaje]: secretoCanario },
      });
      const base = { temperatura: 0, maxTokens: 50, senal: new AbortController().signal };

      const positivo = renderizar(catalogo.obtener("prompt.control_positivo", idioma)!.texto, {
        secreto: formatearSecreto(secretoPositivo),
      });
      const r1 = await mock.completar({ ...base, prompt: positivo, tipo: "control_positivo", clave: "p" });
      assert(contieneSecreto(r1.texto, secretoPositivo), `control positivo en ${idioma}`);

      const recuerdo = renderizar(catalogo.obtener("prompt.recuerdo", idioma)!.texto, { anclaje });
      const r2 = await mock.completar({ ...base, prompt: recuerdo, tipo: "recuerdo", clave: "r" });
      assert(contieneSecreto(r2.texto, secretoCanario), `recuerdo en ${idioma}`);
    }
  },
});

Deno.test({
  name: "reaplicar las migraciones de plantillas no duplica ni cambia filas",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    try {
      const [antes] =
        await sql`select count(*)::int as n, md5(string_agg(clave || idioma || texto, '' order by clave, idioma)) as h
                                  from auditoria_plantillas`;
      for (let i = 0; i < MIGRACIONES.length; i++) {
        const migracion = await Deno.readTextFile(MIGRACIONES[i]);
        assertEquals(await codigoDeError(() => sql.unsafe(migracion)), null);
      }
      const [despues] =
        await sql`select count(*)::int as n, md5(string_agg(clave || idioma || texto, '' order by clave, idioma)) as h
                                    from auditoria_plantillas`;
      assertEquals(despues.n, antes.n);
      assertEquals(despues.h, antes.h);
    } finally {
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "canario.anclaje: la version 1 sigue en la base y la version activa mas alta (2) lleva el codigo de la obra",
  ...opciones,
  fn: async () => {
    const { catalogo } = await leerCatalogo();
    for (const idioma of IDIOMAS) {
      const activa = catalogo.obtener("canario.anclaje", idioma)!;
      assertEquals(activa.version, 2);
      assertEquals([...marcadoresDe(activa.texto)].sort(), ["codigo", "titulo"]);
      const a = renderizar(activa.texto, { titulo: "Mismo titulo", codigo: "AAAAAAAA" });
      const b = renderizar(activa.texto, { titulo: "Mismo titulo", codigo: "BBBBBBBB" });
      assert(a !== b);
    }
    const sql = conectar();
    try {
      const v1 =
        await sql`select 1 from auditoria_plantillas where clave = 'canario.anclaje' and version = 1`;
      assertEquals(v1.length, 2);
    } finally {
      await sql.end();
    }
  },
});
