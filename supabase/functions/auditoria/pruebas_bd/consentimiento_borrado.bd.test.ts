// T23 · Consentimiento, retiro y borrado (design §17; R15.4, R15.6–15.7). Requiere BD_PRUEBAS_URL.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { crearMotor } from "../fases/motor.ts";
import { depsConCliente, ejecutarTodo, prepararEjecucion, Registrador } from "./ayudas/clientes.ts";
import {
  borrarEscenarioFases,
  crearEscenarioFases,
  depsDePrueba,
  type EscenarioFases,
} from "./ayudas/fases.ts";
import { conectar, crearCorrida, SIN_BD, type Sql } from "./ayudas/bd.ts";
import { llamar } from "./ayudas/corridas.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

const TABLAS_CON_CREADOR = [
  "auditoria_canarios",
  "auditoria_sondeos",
  "auditoria_resultados",
  "auditoria_preferencias",
  "auditoria_envios",
];

async function filasDelTitular(
  sql: Sql,
  creadorId: string,
  obras: string[],
): Promise<Record<string, number>> {
  const salida: Record<string, number> = {};
  for (const tabla of TABLAS_CON_CREADOR) {
    const [f] = await sql.unsafe(`select count(*)::int as n from public.${tabla} where creador_id = $1`, [
      creadorId,
    ]);
    salida[tabla] = f.n;
  }
  for (const tabla of ["auditoria_canarios", "auditoria_sondeos", "auditoria_resultados"]) {
    const [f] = await sql.unsafe(
      `select count(*)::int as n from public.${tabla} where obra_id = any($1::uuid[])`,
      [obras],
    );
    salida[`${tabla}.obra_id`] = f.n;
  }
  const [a] = await sql`select count(*)::int as n from auditorias where obra_id = any(${obras}::uuid[])`;
  salida.auditorias = a.n;
  return salida;
}

function todoCero(conteos: Record<string, number>): boolean {
  for (const n of Object.values(conteos)) if (n !== 0) return false;
  return true;
}

/** Corrida real ejecutada con el cliente de prueba y llevada hasta `terminada` (publicada). */
async function corridaRealPublicada(sql: Sql, e: EscenarioFases) {
  const deps = depsConCliente(sql, e, new Registrador());
  await prepararEjecucion(sql, deps, e);
  await ejecutarTodo(deps, e.corridaId);
  const motor = crearMotor(deps);
  for (let i = 0; i < 20; i++) {
    const [c] = await sql`select fase from auditoria_corridas where id = ${e.corridaId}`;
    if (c.fase === "terminada") break;
    await motor.avanzar(e.corridaId);
  }
  await sql`
    insert into auditoria_envios (creador_id, corrida_id, periodo, modo)
    select ${e.creadorId}, id, periodo, modo from auditoria_corridas where id = ${e.corridaId}`;
  return deps;
}

/** Copia las filas a objetos simples: el `Result` de postgres trae metadatos (columnas, sentencia) que pueden
 * diferir entre dos consultas iguales y hacer fallar `assertEquals` aunque los datos sean identicos. */
function filasPlanas(filas: readonly Record<string, unknown>[]): { id: string; contenido: string }[] {
  const salida: { id: string; contenido: string }[] = [];
  for (let i = 0; i < filas.length; i++) {
    salida.push({ id: String(filas[i].id), contenido: String(filas[i].contenido) });
  }
  return salida;
}

Deno.test({
  name:
    "desactivar la auditoria a mitad de corrida marca omitido lo que falta y no llama al modelo por esas obras",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente, { AUDITORIA_LOTE_MAX_SONDEOS: "1" });
      await prepararEjecucion(sql, deps, e);
      const motor = crearMotor(deps);
      await motor.avanzar(e.corridaId); // 1 sondeo (el primero por clave)
      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${e.creadorId}`;
      await ejecutarTodo(deps, e.corridaId);
      const filas = await sql`
        select estado, omitido_motivo from auditoria_sondeos where corrida_id = ${e.corridaId} and creador_id is not null`;
      let omitidos = 0;
      for (const f of filas) {
        if (f.estado === "omitido") {
          omitidos++;
          assertEquals(f.omitido_motivo, "sin_consentimiento");
        } else assertEquals(f.estado, "ok");
      }
      assert(omitidos >= 2, `omitidos ${omitidos}`);
      const deObras = cliente.peticiones.filter((p) => p.tipo === "prefijo" || p.tipo === "recuerdo");
      assertEquals(deObras.length, filas.length - omitidos);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "la siguiente siembra retira el canario de quien desactivo la auditoria y restaura el fragmento",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      const originales = await sql`
        select id, contenido from fragmentos where obra_id in (${e.obraLibre}, ${e.obraPago}) order by id`;
      const h = crearManejador({
        resultadoConfig: { config: depsDePrueba(sql, e.modeloId).config, faltantes: [], invalidas: [] },
        sql,
        motor: { fabricaSembrador: depsDePrueba(sql, e.modeloId).fabricaSembrador, salidaRegistro: () => {} },
      });
      const s1 = await llamar(h, "POST", "/auditoria/canarios/sembrar", { modo: "real" });
      assertEquals(s1.cuerpo.sembradas, 2);
      const sembrados = await sql`
        select f.id from fragmentos f where obra_id in (${e.obraLibre}, ${e.obraPago}) and contenido like '%ECO %'`;
      assertEquals(sembrados.length, 2);

      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${e.creadorId}`;
      const s2 = await llamar(h, "POST", "/auditoria/canarios/sembrar", { modo: "real" });
      assertEquals([s2.cuerpo.retiradas, s2.cuerpo.sembradas], [2, 0]);
      const despues = await sql`
        select id, contenido from fragmentos where obra_id in (${e.obraLibre}, ${e.obraPago}) order by id`;
      assertEquals(filasPlanas(despues), filasPlanas(originales));
      const [o] = await sql`
        select count(*)::int as n from obras where id in (${e.obraLibre}, ${e.obraPago}) and canario is not null`;
      assertEquals(o.n, 0);
      const [c] = await sql`
        select count(*)::int as n from auditoria_canarios where creador_id = ${e.creadorId} and retirado_en is null`;
      assertEquals(c.n, 0);
      // y una corrida nueva ya no planea nada para ese titular
      const otra = await crearCorrida(sql, { modo: "real" });
      try {
        const motor = crearMotor(depsDePrueba(sql, e.modeloId));
        for (let i = 0; i < 5; i++) {
          const [k] = await sql`select fase from auditoria_corridas where id = ${otra}`;
          if (k.fase === "preregistrar") break;
          await motor.avanzar(otra);
        }
        const [s] = await sql`select count(*)::int as n from auditoria_sondeos where corrida_id = ${otra}`;
        assertEquals(s.n, 0);
      } finally {
        await sql`delete from auditoria_corridas where id = ${otra}`;
      }
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "POST /creadores/{id}/borrar: retira los canarios, borra los datos de auditoria y es idempotente",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      const obras = [e.obraLibre, e.obraPago, e.obraProhibida];
      const originales =
        await sql`select id, contenido from fragmentos where obra_id = any(${obras}::uuid[]) order by id`;
      const deps = await corridaRealPublicada(sql, e);
      const antes = await filasDelTitular(sql, e.creadorId, obras);
      assert(antes.auditoria_resultados > 0 && antes.auditorias > 0 && antes.auditoria_canarios === 2);
      assertEquals(antes.auditoria_envios, 1);
      const h = crearManejador({
        resultadoConfig: { config: deps.config, faltantes: [], invalidas: [] },
        sql,
        motor: { fabricaSembrador: deps.fabricaSembrador, salidaRegistro: () => {} },
      });
      const r = await llamar(h, "POST", `/auditoria/creadores/${e.creadorId}/borrar`);
      assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
      assertEquals([r.cuerpo.estado, r.cuerpo.canarios_retirados], ["borrado", 2]);
      assertEquals((r.cuerpo.borrados as Record<string, number>).canarios, 2);
      assertEquals(r.cuerpo.obras_con_canario_no_retirado, []);
      const despues = await filasDelTitular(sql, e.creadorId, obras);
      assert(todoCero(despues), JSON.stringify(despues));
      // fragmentos restaurados y obras.canario limpio; el titular y sus obras siguen existiendo
      const fragmentos =
        await sql`select id, contenido from fragmentos where obra_id = any(${obras}::uuid[]) order by id`;
      assertEquals(filasPlanas(fragmentos), filasPlanas(originales));
      const [o] =
        await sql`select count(*)::int as n from obras where id = any(${obras}::uuid[]) and canario is null`;
      assertEquals(o.n, 3);
      // los controles de la corrida (que no son del titular) siguen
      const [ctl] = await sql`
        select count(*)::int as n from auditoria_canarios where corrida_id = ${e.corridaId}`;
      assert(ctl.n > 0);
      // repetir no falla ni cambia nada
      const otra = await llamar(h, "POST", `/auditoria/creadores/${e.creadorId}/borrar`);
      assertEquals([otra.status, otra.cuerpo.estado], [200, "borrado"]);
      assertEquals(
        (await llamar(h, "POST", `/auditoria/creadores/${crypto.randomUUID()}/borrar`)).status,
        404,
      );
      assertEquals((await llamar(h, "POST", `/auditoria/creadores/x/borrar`)).status, 400);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "borrar con una corrida en curso responde 409 corrida_en_curso y no borra nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const deps = depsConCliente(sql, e, new Registrador());
      await prepararEjecucion(sql, deps, e); // preregistrada, en fase ejecutar
      const antes = await filasDelTitular(sql, e.creadorId, [e.obraLibre, e.obraPago]);
      const h = crearManejador({
        resultadoConfig: { config: deps.config, faltantes: [], invalidas: [] },
        sql,
        motor: { fabricaSembrador: deps.fabricaSembrador, salidaRegistro: () => {} },
      });
      const r = await llamar(h, "POST", `/auditoria/creadores/${e.creadorId}/borrar`);
      assertEquals([r.status, (r.cuerpo.error as { codigo: string }).codigo], [409, "corrida_en_curso"]);
      assertEquals(await filasDelTitular(sql, e.creadorId, [e.obraLibre, e.obraPago]), antes);
      const [p] =
        await sql`select count(*)::int as n from auditoria_canarios where creador_id = ${e.creadorId} and retiro_pedido`;
      assertEquals(p.n, 0);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "borrar al titular en creadores deja cero filas suyas en auditoria_*",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      const obras = [e.obraLibre, e.obraPago, e.obraProhibida];
      await corridaRealPublicada(sql, e);
      const antes = await filasDelTitular(sql, e.creadorId, obras);
      assert(!todoCero(antes));
      await sql`delete from creadores where id = ${e.creadorId}`;
      const despues = await filasDelTitular(sql, e.creadorId, obras);
      assert(todoCero(despues), JSON.stringify(despues));
      // la corrida y sus controles siguen (no son del titular)
      const [c] = await sql`select count(*)::int as n from auditoria_corridas where id = ${e.corridaId}`;
      assertNotEquals(c.n, 0);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});
