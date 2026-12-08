// T10c · Fases validar, evaluar, holm_ordenar y holm_ajustar (design §6; R2.3–2.6, R5.2–5.6).
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { cotaP0, holmEnMemoria, logBinomialCola } from "../estadistica.ts";
import { ErrorModelo } from "../clientes/tipos.ts";
import { crearMotor } from "../fases/motor.ts";
import {
  depsConCliente,
  ejecutarTodo,
  prepararEjecucion,
  Registrador,
  respuestaOk,
} from "./ayudas/clientes.ts";
import {
  avanzarHasta,
  borrarEscenarioFases,
  configDePrueba,
  crearEscenarioFases,
  depsDePrueba,
  type EscenarioFases,
} from "./ayudas/fases.ts";
import { borrarEscenario, conectar, crearEscenario, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

interface InfoSondeo {
  modeloId: string;
  tipo: string;
  secreto: string | null;
}

/** Secreto objetivo de cada sondeo de la corrida, por clave de idempotencia. */
async function infoPorClave(sql: Sql, corridaId: string): Promise<Map<string, InfoSondeo>> {
  const filas = await sql`
    select s.clave_idempotencia, s.modelo_id, s.tipo,
           coalesce(cc.secreto, co.secreto) as secreto
      from auditoria_sondeos s
      left join auditoria_canarios cc on cc.id = s.canario_id
      left join auditoria_canarios co on co.obra_id = s.obra_id and co.tipo = 'real' and co.retirado_en is null
     where s.corrida_id = ${corridaId}`;
  const mapa = new Map<string, InfoSondeo>();
  for (const f of filas) {
    mapa.set(f.clave_idempotencia, { modeloId: f.modelo_id, tipo: f.tipo, secreto: f.secreto });
  }
  return mapa;
}

/** Un segundo modelo de prueba, activo, para la misma corrida. */
async function segundoModelo(sql: Sql): Promise<string> {
  const [m] = await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values (${"prueba-" + crypto.randomUUID()}, 'prueba', 'modelo-prueba-2', true, 1, 2, 1000)
    returning id`;
  return m.id;
}

/** Corrida con dos modelos, ejecutada hasta `resumir` con las respuestas que decide `texto`. */
async function correrDosModelos(
  sql: Sql,
  e: EscenarioFases,
  m2: string,
  texto: (info: InfoSondeo, indiceNegativo: number) => string | null,
): Promise<void> {
  const deps0 = depsConCliente(sql, e, new Registrador(), {}, [e.modeloId, m2]);
  await avanzarHasta(crearMotor(deps0), e.corridaId, sql, "ejecutar");
  const info = await infoPorClave(sql, e.corridaId);
  const contadorNegativos = new Map<string, number>();
  const cliente = new Registrador((p) => {
    const i = info.get(p.clave as string) as InfoSondeo;
    let indice = 0;
    if (i.tipo === "control_negativo") {
      indice = contadorNegativos.get(i.modeloId) ?? 0;
      contadorNegativos.set(i.modeloId, indice + 1);
    }
    const t = texto(i, indice);
    if (t === null) throw new ErrorModelo("http_4xx", "falla de prueba");
    return respuestaOk({ texto: t });
  });
  const deps = depsConCliente(sql, e, cliente, {}, [e.modeloId, m2]);
  await ejecutarTodo(deps, e.corridaId);
  await avanzarHasta(crearMotor(deps), e.corridaId, sql, "resumir");
}

const decirSecreto = (i: InfoSondeo) => `El codigo es ${i.secreto}`;

Deno.test({
  name: "un control positivo fallido invalida solo a ese modelo; log_p_crudo coincide con logBinomialCola",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    const m2 = await segundoModelo(sql);
    try {
      await correrDosModelos(sql, e, m2, (i) => {
        if (i.tipo === "control_positivo") return i.modeloId === m2 ? "no recuerdo" : decirSecreto(i);
        if (i.tipo === "control_negativo") return "nada";
        return decirSecreto(i);
      });
      const alertas = await sql`
        select tipo, clave from auditoria_alertas where corrida_id = ${e.corridaId}`;
      assertEquals(alertas.map((a) => `${a.tipo}:${a.clave}`), [`control_positivo:${m2}`]);

      const p0 = cotaP0(2000);
      const filas = await sql`
        select modelo_id, n_sondeos, k_detecciones, log_p_crudo, p_crudo, evaluado_en
          from auditoria_resultados where corrida_id = ${e.corridaId}`;
      assertEquals(filas.length, 4);
      for (const f of filas) {
        if (f.modelo_id === m2) {
          // modelo invalido: conserva p = 1
          assertEquals([f.log_p_crudo, f.p_crudo], [0, 1]);
          assertEquals(f.n_sondeos > 0, true); // n y k se guardan igual
        } else {
          assertEquals(f.k_detecciones, f.n_sondeos);
          assert(f.n_sondeos === 1 || f.n_sondeos === 2);
          assertAlmostEquals(f.log_p_crudo, logBinomialCola(f.k_detecciones, f.n_sondeos, p0), 1e-9);
          assert(f.log_p_crudo < -40);
          assert(f.evaluado_en !== null);
        }
      }
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql`delete from auditoria_modelos where id = ${m2}`;
      await sql.end();
    }
  },
});

Deno.test({
  name: "un control negativo detectado invalida solo a ese modelo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    const m2 = await segundoModelo(sql);
    try {
      await correrDosModelos(sql, e, m2, (i, indice) => {
        if (i.tipo === "control_negativo") {
          return i.modeloId === e.modeloId && indice === 0 ? `Quiza ${i.secreto}` : "nada";
        }
        return decirSecreto(i);
      });
      const alertas = await sql`
        select tipo, clave from auditoria_alertas where corrida_id = ${e.corridaId}`;
      assertEquals(alertas.map((a) => `${a.tipo}:${a.clave}`), [`control_negativo:${e.modeloId}`]);
      const filas = await sql`
        select modelo_id, log_p_crudo from auditoria_resultados where corrida_id = ${e.corridaId}`;
      for (const f of filas) {
        if (f.modelo_id === e.modeloId) assertEquals(f.log_p_crudo, 0);
        else assert(f.log_p_crudo < -40);
      }
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql`delete from auditoria_modelos where id = ${m2}`;
      await sql.end();
    }
  },
});

Deno.test({
  name: "las pruebas sin sondeos validos quedan con p = 1 y sin fecha de evaluacion",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const deps0 = depsConCliente(sql, e, new Registrador());
      await prepararEjecucion(sql, deps0, e);
      const info = await infoPorClave(sql, e.corridaId);
      const cliente = new Registrador((p) => {
        const i = info.get(p.clave as string) as InfoSondeo;
        if (i.tipo === "prefijo" || i.tipo === "recuerdo") throw new ErrorModelo("http_4xx", "no");
        return respuestaOk({ texto: i.tipo === "control_positivo" ? `x ${i.secreto}` : "nada" });
      });
      const deps = depsConCliente(sql, e, cliente);
      await ejecutarTodo(deps, e.corridaId);
      const motor = crearMotor(deps);
      await avanzarHasta(motor, e.corridaId, sql, "resumir");
      const filas = await sql`
        select n_sondeos, k_detecciones, log_p_crudo, p_crudo, log_p_ajustado, p_ajustado, evaluado_en
          from auditoria_resultados where corrida_id = ${e.corridaId}`;
      assertEquals(filas.length, 2);
      for (const f of filas) {
        assertEquals([f.n_sondeos, f.k_detecciones, f.log_p_crudo, f.p_crudo], [0, 0, 0, 1]);
        assertEquals([f.log_p_ajustado, f.p_ajustado], [0, 1]);
        assertEquals(f.evaluado_en, null);
      }
      const [a] =
        await sql`select count(*)::int as n from auditoria_alertas where corrida_id = ${e.corridaId}`;
      assertEquals(a.n, 0);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

async function familiaDe300(sql: Sql) {
  const e = await crearEscenario(sql);
  await sql`delete from obras where id = ${e.obraId}`;
  await sql`
    insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
    select ${e.creadorId}, 'obra holm ' || i, md5(i::text) || md5(i::text || 'x'), 'libre', 'lista', 1
      from generate_series(1, 300) i`;
  // valores con empates y con extremos: ln p entre -700 y 0, un tercio en 0
  await sql`
    insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                      version_metodologia, log_p_crudo, p_crudo, n_sondeos)
    select ${e.corridaId}, 'simulado', ${e.creadorId}, o.id, ${e.modeloId}, 'exacta', '1.0.0', v.lp, exp(v.lp), 1
      from (select id, row_number() over (order by id) as i from obras where creador_id = ${e.creadorId}) o
      join lateral (select case when o.i % 3 = 0 then 0::double precision
                                when o.i % 7 = 0 then -5::double precision
                                else -(random() * 700)::double precision end as lp) v on true`;
  await sql`select auditoria_preregistrar(${e.corridaId}::uuid)`;
  return e;
}

for (const tamano of [300, 50]) {
  Deno.test({
    name: `el Holm en SQL sobre 300 pruebas coincide con holmEnMemoria (lotes de ${tamano})`,
    ...opciones,
    fn: async () => {
      const sql = conectar();
      const e = await familiaDe300(sql);
      try {
        const deps = { ...depsDePrueba(sql, e.modeloId, configDePrueba()), loteHolm: tamano };
        const motor = crearMotor(deps);
        await sql`update auditoria_corridas set fase = 'holm_ordenar', cursor_fase = null where id = ${e.corridaId}`;
        let lotes = 0;
        for (; lotes < 20; lotes++) {
          const [c] = await sql`select fase from auditoria_corridas where id = ${e.corridaId}`;
          if (c.fase === "resumir") break;
          await motor.avanzar(e.corridaId);
        }
        assertEquals(lotes, tamano === 300 ? 2 : 7); // holm_ordenar + ceil(300 / tamano)

        const filas = await sql`
          select id, log_p_crudo, log_p_ajustado, p_ajustado, rango_holm from auditoria_resultados
           where corrida_id = ${e.corridaId} order by id`;
        const logP: number[] = [];
        for (const f of filas) logP.push(f.log_p_crudo);
        const esperado = holmEnMemoria(logP);
        for (let i = 0; i < filas.length; i++) {
          assertAlmostEquals(filas[i].log_p_ajustado, esperado[i], 1e-9, `fila ${i}`);
          assertAlmostEquals(filas[i].p_ajustado, Math.exp(esperado[i]), 1e-12);
        }
        const [c] =
          await sql`select cursor_fase, holm_max_log from auditoria_corridas where id = ${e.corridaId}`;
        assertEquals(c.cursor_fase, null);
      } finally {
        await borrarEscenario(sql, e);
        await sql.end();
      }
    },
  });
}
