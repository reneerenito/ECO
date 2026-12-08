// Anclajes con codigo de obra: dos obras con el mismo titulo, de titulares distintos, no se confunden.
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { codigoDeObra } from "../prompts.ts";
import { formatearSecreto } from "../canarios.ts";
import { contieneSecreto } from "../detector.ts";
import { borrarInsertados, insertarPlan, type PlanObra } from "../herramientas/datos_sinteticos.ts";
import { correrSimulada } from "./ayudas/corridas.ts";
import { conectar, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

const OBRA: PlanObra = {
  titulo: "Notas de ahorro",
  regla: "libre",
  idioma: "es",
  parrafos: [
    "Primer parrafo de las notas, con texto suficiente para sembrar un canario.",
    "Segundo parrafo de las notas, con otra idea.",
    "Tercer parrafo de las notas, que cierra el razonamiento.",
  ],
};

async function modeloMock(sql: Sql): Promise<boolean> {
  const antes = (await sql`select 1 from auditoria_modelos where proveedor = 'eco-mock'`).length > 0;
  await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 1000)
    on conflict (proveedor, id_modelo) do update set activo = true`;
  return antes;
}

Deno.test({
  name:
    "dos obras con el mismo titulo de titulares distintos: anclajes distintos y cada deteccion va a su obra",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const habiaMock = await modeloMock(sql);
    const datos = await insertarPlan(sql, [
      { nombre: "Titular A", obras: [OBRA] },
      { nombre: "Titular B", obras: [OBRA] },
    ]);
    const corridas: string[] = [];
    try {
      const obraA = datos[0].obras[0].id;
      const obraB = datos[1].obras[0].id;
      const lectura = async (corridaId: string) => {
        const filas = await sql`
          select s.obra_id, s.tipo, s.respuesta, s.detecto_objetivo, s.detecto_control_id, s.prompt
            from auditoria_sondeos s
           where s.corrida_id = ${corridaId} and s.obra_id in (${obraA}, ${obraB})`;
        return filas;
      };
      const canarios = await (async () => {
        await correrSimulada(sql, { probabilidad: 1 }).then((c) => corridas.push(c.id));
        return await sql`
          select obra_id, secreto, texto_canario from auditoria_canarios
           where obra_id in (${obraA}, ${obraB}) and tipo = 'real' and retirado_en is null`;
      })();
      assertEquals(canarios.length, 2);
      const a = canarios.find((c) => c.obra_id === obraA)!;
      const b = canarios.find((c) => c.obra_id === obraB)!;
      assertNotEquals(a.secreto, b.secreto);
      // el mismo titulo, pero anclajes distintos por el codigo de la obra
      const anclajeA = (a.texto_canario as string).replace(formatearSecreto(a.secreto), "").trim();
      const anclajeB = (b.texto_canario as string).replace(formatearSecreto(b.secreto), "").trim();
      assert(anclajeA.includes("«Notas de ahorro»") && anclajeB.includes("«Notas de ahorro»"));
      assertNotEquals(anclajeA, anclajeB);
      assert(anclajeA.includes(codigoDeObra(obraA)) && anclajeB.includes(codigoDeObra(obraB)));

      // ---- el mock recuerda las dos obras: cada respuesta trae el secreto de SU obra y no el de la otra ----
      const completa = await lectura(corridas[0]);
      assertEquals(completa.length, 4); // prefijo y recuerdo de cada obra
      for (const f of completa) {
        const propio = f.obra_id === obraA ? a : b;
        const ajeno = f.obra_id === obraA ? b : a;
        assert(contieneSecreto(f.respuesta, propio.secreto), `${f.tipo}: falta su secreto`);
        assert(!contieneSecreto(f.respuesta, ajeno.secreto), `${f.tipo}: trae el secreto de la otra obra`);
        assertEquals([f.detecto_objetivo, f.detecto_control_id], [true, null]);
      }

      // ---- el mock solo recuerda la obra A: la deteccion es de A y B queda sin hallazgos ----
      const soloA = await correrSimulada(sql, {
        probabilidad: 1,
        ajustarMock: (c) => {
          const memoria: Record<string, string> = {};
          for (const [ancla, secreto] of Object.entries(c.memoria)) {
            if (secreto === a.secreto) memoria[ancla] = secreto;
          }
          return { ...c, memoria };
        },
      });
      corridas.push(soloA.id);
      const parcial = await lectura(soloA.id);
      for (const f of parcial) {
        assertEquals(
          f.detecto_objetivo,
          f.obra_id === obraA,
          `${f.tipo} de ${f.obra_id === obraA ? "A" : "B"}`,
        );
        assert(!contieneSecreto(f.respuesta, b.secreto));
      }
      const niveles = await sql`
        select obra_id, nivel from auditoria_resultados where corrida_id = ${soloA.id} order by obra_id`;
      const nivelDe = (id: string) => niveles.find((n) => n.obra_id === id)!.nivel;
      assertEquals([nivelDe(obraA), nivelDe(obraB)], ["evidencia", "sin_hallazgos"]);
      // los prompts de las dos obras traen su propio codigo
      for (const f of parcial) {
        const propio = f.obra_id === obraA ? obraA : obraB;
        const ajeno = f.obra_id === obraA ? obraB : obraA;
        assert((f.prompt as string).includes(codigoDeObra(propio)));
        assert(!(f.prompt as string).includes(codigoDeObra(ajeno)));
      }
    } finally {
      await sql`delete from auditoria_corridas where id = any(${corridas}::uuid[])`;
      await borrarInsertados(sql, datos);
      if (!habiaMock) await sql`delete from auditoria_modelos where proveedor = 'eco-mock'`;
      await sql.end();
    }
  },
});
