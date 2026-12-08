// T10a · Fases sembrar, planear y preregistrar (design §9.2; R1, R2.1–2.2, R6, R10.1–10.2, R15.3–15.5b).
// Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { ErrorMotor } from "../fases/tipos.ts";
import { detectarSecretoEnTexto } from "./ayudas/secretos.ts";
import {
  avanzarHasta,
  borrarEscenarioFases,
  configDePrueba,
  crearEscenarioFases,
  motorDePrueba,
} from "./ayudas/fases.ts";
import {
  codigoDeError,
  conectar,
  crearCorrida,
  crearSondeo,
  sha256Hex,
  SIN_BD,
  type Sql,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

async function conteos(sql: Sql, corridaId: string) {
  const [s] = await sql`select count(*)::int as n from auditoria_sondeos where corrida_id = ${corridaId}`;
  const [r] = await sql`select count(*)::int as n from auditoria_resultados where corrida_id = ${corridaId}`;
  const [cn] = await sql`
    select count(*)::int as n from auditoria_canarios where corrida_id = ${corridaId} and tipo = 'control_negativo'`;
  const [cp] = await sql`
    select count(*)::int as n from auditoria_canarios where corrida_id = ${corridaId} and tipo = 'control_positivo'`;
  return { sondeos: s.n, pruebas: r.n, negativos: cn.n, positivos: cp.n };
}

for (const modo of ["simulado", "real"] as const) {
  Deno.test({
    name:
      `${modo}: sembrar y planear crean pruebas, sondeos y controles; planear dos veces da los mismos conteos`,
    ...opciones,
    fn: async () => {
      const sql = conectar();
      const e = await crearEscenarioFases(sql, modo);
      try {
        const motor = motorDePrueba(sql, e.modeloId);
        await avanzarHasta(motor, e.corridaId, sql, "preregistrar");

        // la obra libre y la de pago tienen canario; la prohibida y la del titular sin consentimiento, no
        const canarios = await sql`
          select obra_id, siembra, sembrado from auditoria_canarios where tipo = 'real' and obra_id = any(${[
          e.obraLibre,
          e.obraPago,
          e.obraProhibida,
          e.obraSinConsentimiento,
        ]})`;
        assertEquals(canarios.length, 2);
        for (const c of canarios) {
          assertEquals(c.sembrado, true);
          assertEquals(c.siembra, modo === "real" ? "servido" : "simulada");
        }

        // libre: prefijo + recuerdo; de pago: solo recuerdo; 1 modelo. 5 controles negativos (minimo) y 1 positivo.
        const primera = await conteos(sql, e.corridaId);
        assertEquals(primera, { sondeos: 3 + 5 + 1, pruebas: 2, negativos: 5, positivos: 1 });
        const tipos = await sql`
          select o.regla, s.tipo from auditoria_sondeos s join obras o on o.id = s.obra_id
           where s.corrida_id = ${e.corridaId} order by o.regla, s.tipo`;
        assertEquals(tipos.map((t) => `${t.regla}:${t.tipo}`), [
          "libre:prefijo",
          "libre:recuerdo",
          "de_pago:recuerdo",
        ]);
        const prohibidas = await sql`
          select 1 from auditoria_sondeos where corrida_id = ${e.corridaId} and obra_id = ${e.obraProhibida}`;
        assertEquals(prohibidas.length, 0);

        // planear de nuevo desde el principio: mismos conteos
        await sql`update auditoria_corridas set fase = 'planear', cursor_fase = null where id = ${e.corridaId}`;
        await avanzarHasta(motor, e.corridaId, sql, "preregistrar");
        assertEquals(await conteos(sql, e.corridaId), primera);
      } finally {
        await borrarEscenarioFases(sql, e);
        await sql.end();
      }
    },
  });
}

Deno.test({
  name: "ningun prompt de obra ni de control negativo contiene un secreto; el positivo solo el suyo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      const motor = motorDePrueba(sql, e.modeloId);
      await avanzarHasta(motor, e.corridaId, sql, "preregistrar");
      const sondeos = await sql`
        select s.tipo, s.prompt, s.canario_id from auditoria_sondeos s where s.corrida_id = ${e.corridaId}`;
      const secretos = await sql`
        select id, secreto from auditoria_canarios
         where corrida_id = ${e.corridaId} or obra_id in (${e.obraLibre}, ${e.obraPago})`;
      assert(sondeos.length > 0);
      for (const s of sondeos) {
        for (const c of secretos) {
          const propio = s.tipo === "control_positivo" && s.canario_id === c.id;
          assertEquals(detectarSecretoEnTexto(s.prompt, c.secreto), propio, `prompt ${s.tipo}`);
        }
      }
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "el prefijo se arma con el fragmento sembrado sin el canario (modo real)",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      await avanzarHasta(motorDePrueba(sql, e.modeloId), e.corridaId, sql, "preregistrar");
      const [c] = await sql`
        select c.sufijo_anexado, f.contenido from auditoria_canarios c join fragmentos f on f.id = c.fragmento_id
         where c.obra_id = ${e.obraLibre}`;
      assert((c.contenido as string).endsWith(c.sufijo_anexado));
      const [p] = await sql`
        select prompt from auditoria_sondeos where corrida_id = ${e.corridaId} and tipo = 'prefijo'`;
      const anterior = (c.contenido as string).slice(0, -(c.sufijo_anexado as string).length).trim();
      assert(
        (p.prompt as string).includes(anterior.slice(-40)),
        "el prefijo debe traer el final del fragmento",
      );
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "pruebas_planeadas y sondeos_planeados coinciden con las filas; hash_prompts es reproducible",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const motor = motorDePrueba(sql, e.modeloId);
      await avanzarHasta(motor, e.corridaId, sql, "preregistrar");
      const antes = await conteos(sql, e.corridaId);
      const r = await motor.avanzar(e.corridaId);
      assertEquals([r.fase, r.faseTerminada, r.faseSiguiente], ["preregistrar", true, "ejecutar"]);

      const [c] = await sql`select * from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(c.estado, "en_curso");
      assertEquals(c.fase, "ejecutar");
      assertEquals(c.sondeos_planeados, antes.sondeos);
      assertEquals(c.pruebas_planeadas, antes.pruebas);
      assertEquals(c.cursor_fase, null);

      // el hash se recalcula desde el prompt de cada sondeo: sha256 de la concatenacion ordenada por clave
      const filas = await sql`
        select clave_idempotencia, prompt, hash_prompt from auditoria_sondeos
         where corrida_id = ${e.corridaId} order by clave_idempotencia`;
      let concatenado = "";
      for (const f of filas) {
        assertEquals(f.hash_prompt, await sha256Hex(f.prompt));
        concatenado += f.hash_prompt;
      }
      assertEquals(c.hash_prompts, await sha256Hex(concatenado));

      // otra corrida con la misma semilla y los mismos datos: mismos prompts de obra
      const otra = await crearCorrida(sql);
      try {
        await avanzarHasta(motor, otra, sql, "preregistrar");
        const a = await sql`
          select hash_prompt from auditoria_sondeos
           where corrida_id = ${e.corridaId} and tipo in ('prefijo', 'recuerdo', 'control_negativo')
           order by hash_prompt`;
        const b = await sql`
          select hash_prompt from auditoria_sondeos
           where corrida_id = ${otra} and tipo in ('prefijo', 'recuerdo', 'control_negativo')
           order by hash_prompt`;
        assertEquals(b.map((x) => x.hash_prompt), a.map((x) => x.hash_prompt));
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
  name: "tras el preregistro, insertar un sondeo falla",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const motor = motorDePrueba(sql, e.modeloId);
      await avanzarHasta(motor, e.corridaId, sql, "ejecutar");
      assertEquals(await codigoDeError(() => crearSondeo(sql, e)), "55000");
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "un titular sin consentimiento no tiene canarios ni sondeos",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    try {
      await avanzarHasta(motorDePrueba(sql, e.modeloId), e.corridaId, sql, "ejecutar");
      const canarios = await sql`
        select 1 from auditoria_canarios where creador_id = ${e.creadorSinConsentimiento}`;
      const sondeos = await sql`
        select 1 from auditoria_sondeos where creador_id = ${e.creadorSinConsentimiento}`;
      const resultados = await sql`
        select 1 from auditoria_resultados where creador_id = ${e.creadorSinConsentimiento}`;
      const [obra] = await sql`select canario from obras where id = ${e.obraSinConsentimiento}`;
      const [fragmento] = await sql`
        select contenido from fragmentos where obra_id = ${e.obraSinConsentimiento} order by orden limit 1`;
      assertEquals([canarios.length, sondeos.length, resultados.length], [0, 0, 0]);
      assertEquals(obra.canario, null);
      assert(!(fragmento.contenido as string).includes("ECO"), "el fragmento no debe tener canario");
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "si el titular retira el consentimiento, sembrar retira su canario y deja el fragmento intacto",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql, "real");
    const otra = await crearCorrida(sql, { modo: "real" });
    try {
      const motor = motorDePrueba(sql, e.modeloId);
      const [original] = await sql`
        select f.id, f.contenido from fragmentos f where obra_id = ${e.obraLibre} order by orden`;
      await avanzarHasta(motor, e.corridaId, sql, "planear");
      const [sembrada] = await sql`select canario from obras where id = ${e.obraLibre}`;
      assertNotEquals(sembrada.canario, null);

      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${e.creadorId}`;
      await motor.avanzar(otra); // fase sembrar de otra corrida: retira
      const [c] = await sql`
        select retirado_en from auditoria_canarios where obra_id = ${e.obraLibre}`;
      assert(c.retirado_en !== null);
      const [obra] = await sql`select canario from obras where id = ${e.obraLibre}`;
      assertEquals(obra.canario, null);
      const fragmentos = await sql`
        select id, contenido from fragmentos where obra_id = ${e.obraLibre} order by orden`;
      assertEquals(fragmentos[0].contenido, original.contenido);
      assertEquals(fragmentos.length, 3);
    } finally {
      await borrarEscenarioFases(sql, e, [otra]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "el cursor y el avance de fase se guardan con el lote; un lote por obra recorre todas",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const motor = motorDePrueba(sql, e.modeloId, configDePrueba({ AUDITORIA_LOTE_MAX_SONDEOS: "1" }));
      const r1 = await motor.avanzar(e.corridaId);
      assertEquals([r1.fase, r1.faseTerminada, r1.pendientes], ["sembrar", false, 1]);
      const [c1] =
        await sql`select fase, cursor_fase, lote_activo_id from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(c1.fase, "sembrar");
      assertNotEquals(c1.cursor_fase, null);
      assertEquals(c1.lote_activo_id, null);
      const r2 = await motor.avanzar(e.corridaId);
      assertEquals(r2.faseTerminada, false);
      const r3 = await motor.avanzar(e.corridaId); // sin obras que sembrar: termina
      assertEquals([r3.faseTerminada, r3.faseSiguiente], [true, "planear"]);
      const [c3] = await sql`select fase, cursor_fase from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c3.fase, c3.cursor_fase], ["planear", null]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "avanzar con el arriendo tomado por otro lote responde lote_en_curso y no cambia nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      await sql`select auditoria_tomar_lote(${e.corridaId}::uuid, ${crypto.randomUUID()}::uuid, 60)`;
      const error = await assertRejects(
        () => motorDePrueba(sql, e.modeloId).avanzar(e.corridaId),
        ErrorMotor,
      );
      assertEquals(error.codigo, "lote_en_curso");
      const [c] = await sql`select fase, cursor_fase from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals([c.fase, c.cursor_fase], ["sembrar", null]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "una corrida en estado final no se avanza",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      await sql`update auditoria_corridas set estado = 'cancelada' where id = ${e.corridaId}`;
      const error = await assertRejects(
        () => motorDePrueba(sql, e.modeloId).avanzar(e.corridaId),
        ErrorMotor,
      );
      assertEquals(error.codigo, "corrida_terminada");
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});
