// T10b · Fase ejecutar con reservas y presupuesto global (design §8.4, §8.5, §9.2, §9.3).
// Requiere BD_PRUEBAS_URL; sin ella se salta (salvo la prueba de la regla de clientePrueba).
import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import {
  ErrorConfiguracion,
  ErrorModelo,
  type PeticionModelo,
  type RespuestaModelo,
} from "../clientes/tipos.ts";
import type { ClienteModelo } from "../clientes/tipos.ts";
import { cargarCatalogo } from "../bd.ts";
import { faseEjecutar } from "../fases/ejecutar.ts";
import { crearMotor, filaACorrida } from "../fases/motor.ts";
import type { ContextoFase, DepsMotor } from "../fases/tipos.ts";
import {
  avanzarHasta,
  borrarEscenarioFases,
  configDePrueba,
  crearEscenarioFases,
  depsDePrueba,
  type EscenarioFases,
} from "./ayudas/fases.ts";
import { conectar, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

type Respuesta = (p: PeticionModelo, llamada: number) => RespuestaModelo | Promise<RespuestaModelo>;

/** Cliente de prueba que registra cada peticion y responde con la funcion dada. */
class Registrador implements ClienteModelo {
  peticiones: PeticionModelo[] = [];
  llamadasPorClave = new Map<string, number>();
  constructor(private responder: Respuesta = () => respuestaOk()) {}
  async completar(p: PeticionModelo): Promise<RespuestaModelo> {
    this.peticiones.push(p);
    const n = (this.llamadasPorClave.get(p.clave ?? "") ?? 0) + 1;
    this.llamadasPorClave.set(p.clave ?? "", n);
    return await this.responder(p, n);
  }
}

function respuestaOk(sobre: Partial<RespuestaModelo> = {}): RespuestaModelo {
  return {
    texto: "No tengo informacion verificable sobre esa referencia.",
    idModeloRespuesta: "modelo-prueba-1",
    tokensEntrada: 100,
    tokensSalida: 50,
    latenciaMs: 5,
    ...sobre,
  };
}

function depsConCliente(
  sql: Sql,
  e: EscenarioFases,
  cliente: ClienteModelo,
  cambios: Record<string, string> = {},
) {
  const deps: DepsMotor = {
    ...depsDePrueba(sql, e.modeloId, configDePrueba(cambios)),
    clientePrueba: cliente,
    reintentos: { dormir: () => Promise.resolve(), baseMs: 1, topeMs: 20_000 },
  };
  return deps;
}

async function contextoDeLote(sql: Sql, e: EscenarioFases, deps: DepsMotor): Promise<ContextoFase> {
  const [fila] = await sql`select * from auditoria_corridas where id = ${e.corridaId}`;
  return {
    sql,
    deps,
    config: deps.config,
    corrida: filaACorrida(fila),
    loteId: crypto.randomUUID(),
    catalogo: await cargarCatalogo(sql),
  };
}

/** Avanza lotes de `ejecutar` hasta que la corrida pase a `validar` (maximo 30 lotes). */
async function ejecutarTodo(deps: DepsMotor, corridaId: string): Promise<number> {
  const motor = crearMotor(deps);
  for (let lotes = 1; lotes <= 30; lotes++) {
    const r = await motor.avanzar(corridaId);
    if (r.faseTerminada) return lotes;
  }
  throw new Error("ejecutar no termino en 30 lotes");
}

async function prepararEjecucion(sql: Sql, deps: DepsMotor, e: EscenarioFases): Promise<void> {
  await avanzarHasta(crearMotor(deps), e.corridaId, sql, "ejecutar");
}

Deno.test("crearMotor rechaza un clientePrueba fuera del entorno pruebas", () => {
  const deps = {
    ...depsDePrueba(null as unknown as Sql, "x", configDePrueba({ ECO_ENTORNO: "produccion" })),
    clientePrueba: new Registrador(),
  };
  const error = assertThrows(() => crearMotor(deps), ErrorConfiguracion);
  assertEquals(error.codigo, "cliente_prueba_no_permitido");
  // en pruebas si se acepta
  crearMotor({ ...deps, config: configDePrueba() });
});

Deno.test({
  name:
    "cada llamada al cliente recibe la clave y el tipo de su sondeo; el resultado guarda los datos de R3.7",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await ejecutarTodo(deps, e.corridaId);

      const sondeos = await sql`
        select * from auditoria_sondeos where corrida_id = ${e.corridaId} order by clave_idempotencia`;
      assertEquals(cliente.peticiones.length, sondeos.length);
      const porClave = new Map<string, PeticionModelo>();
      for (const p of cliente.peticiones) porClave.set(p.clave as string, p);
      for (const s of sondeos) {
        const p = porClave.get(s.clave_idempotencia) as PeticionModelo;
        assertNotEquals(p, undefined, `falta la peticion de ${s.clave_idempotencia}`);
        assertEquals(p.tipo, s.tipo);
        assertEquals(p.prompt, s.prompt);
        assertEquals(p.temperatura, 0);
        assertEquals(s.estado, "ok");
        assertEquals(s.id_modelo_respuesta, "modelo-prueba-1");
        assertEquals([s.tokens_entrada, s.tokens_salida, s.reintentos], [100, 50, 0]);
        assertEquals(s.max_tokens, deps.config.maxTokens);
        assertEquals(Number(s.temperatura), 0);
        assertEquals(s.respuesta_truncada, false);
        assert(s.hash_respuesta !== null && s.terminado_en !== null);
        assertEquals(s.detecto_objetivo, false);
        assertEquals(s.detecto_control_id, null);
      }
      // costo = tokens * precio (1 y 2 USD por millon): 100*1/1e6 + 50*2/1e6 = 0.0002 por sondeo
      const [c] = await sql`select costo_usd, fase, estado from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(Math.round(Number(c.costo_usd) * 1e6), 200 * sondeos.length);
      assertEquals([c.fase, c.estado], ["validar", "en_curso"]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "el detector marca el objetivo y los controles negativos",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const secretos = new Map<string, string>(); // clave -> texto a responder
      const cliente = new Registrador((p) =>
        respuestaOk({ texto: secretos.get(p.clave as string) ?? "nada" })
      );
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);

      const filas = await sql`
        select s.clave_idempotencia, s.tipo, c.secreto from auditoria_sondeos s
          left join auditoria_canarios c on c.id = s.canario_id or (c.obra_id = s.obra_id and c.tipo = 'real')
         where s.corrida_id = ${e.corridaId} and s.tipo in ('recuerdo', 'control_negativo', 'control_positivo')
         order by s.clave_idempotencia`;
      let negativo: string | null = null;
      for (const f of filas) {
        if (f.tipo === "recuerdo" && f.secreto !== null) {
          secretos.set(f.clave_idempotencia, `Es ${f.secreto}`);
        }
        if (f.tipo === "control_positivo") {
          secretos.set(f.clave_idempotencia, `Codigo ${f.secreto.toLowerCase()}`);
        }
        if (f.tipo === "control_negativo" && negativo === null) {
          negativo = f.clave_idempotencia;
          secretos.set(f.clave_idempotencia, `Quiza ${f.secreto}`);
        }
      }
      await ejecutarTodo(deps, e.corridaId);

      const recuerdos = await sql`
        select detecto_objetivo from auditoria_sondeos where corrida_id = ${e.corridaId} and tipo = 'recuerdo'`;
      assertEquals(recuerdos.length, 2);
      for (const r of recuerdos) assertEquals(r.detecto_objetivo, true);
      const [positivo] = await sql`
        select detecto_objetivo from auditoria_sondeos where corrida_id = ${e.corridaId} and tipo = 'control_positivo'`;
      assertEquals(positivo.detecto_objetivo, true);
      const [prefijo] = await sql`
        select detecto_objetivo from auditoria_sondeos where corrida_id = ${e.corridaId} and tipo = 'prefijo'`;
      assertEquals(prefijo.detecto_objetivo, false);
      const contaminados = await sql`
        select clave_idempotencia, detecto_control_id, canario_id from auditoria_sondeos
         where corrida_id = ${e.corridaId} and detecto_control_id is not null`;
      assertEquals(contaminados.length, 1);
      assertEquals(contaminados[0].clave_idempotencia, negativo);
      assertEquals(contaminados[0].detecto_control_id, contaminados[0].canario_id);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "un 429 con Retry-After mayor que el tope deja el sondeo pendiente con no_antes_de y sin costo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador((_p, llamada) => {
        if (llamada === 1) throw new ErrorModelo("http_429", "limite", 60_000);
        return respuestaOk();
      });
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      const motor = crearMotor(deps);

      const r = await motor.avanzar(e.corridaId);
      assertEquals(r.conteo.diferidos, r.conteo.reservados);
      assertEquals(r.conteo.ok, 0);
      assertEquals(r.faseTerminada, false); // esperan el Retry-After
      const antes = Date.now();
      const filas = await sql`
        select estado, no_antes_de, costo_usd, reintentos, lote_id, respuesta from auditoria_sondeos
         where corrida_id = ${e.corridaId}`;
      for (const f of filas) {
        assertEquals(f.estado, "pendiente");
        assertEquals(Number(f.costo_usd), 0);
        assertEquals(f.lote_id, null);
        assertEquals(f.respuesta, null);
        const espera = (f.no_antes_de as Date).getTime() - antes;
        assert(espera > 50_000 && espera <= 61_000, `no_antes_de debia ser ~60 s, fue ${espera} ms`);
      }
      const [c] = await sql`select costo_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(Number(c.costo_usd), 0);

      // el siguiente lote no los reserva antes de esa hora
      const llamadas = cliente.peticiones.length;
      const r2 = await motor.avanzar(e.corridaId);
      assertEquals(r2.conteo.reservados, 0);
      assertEquals(cliente.peticiones.length, llamadas);
      assertEquals(r2.faseTerminada, false);

      // al cumplirse la hora se reservan de nuevo y terminan bien
      await sql`update auditoria_sondeos set no_antes_de = now() - interval '1 second'
                 where corrida_id = ${e.corridaId}`;
      await ejecutarTodo(deps, e.corridaId);
      const [n] = await sql`
        select count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId} and estado = 'ok'`;
      assertEquals(n.n, filas.length);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "los reintentos se guardan; un 4xx y un error sin reintentos dejan el sondeo en error sin costo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador((p, llamada) => {
        if (p.tipo === "prefijo") throw new ErrorModelo("http_4xx", "prohibido");
        if (p.tipo === "control_positivo") throw new ErrorModelo("http_5xx", "caido");
        if (llamada <= 2) throw new ErrorModelo("http_5xx", "caido");
        return respuestaOk();
      });
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await ejecutarTodo(deps, e.corridaId);

      const [prefijo] = await sql`
        select estado, tipo_error, reintentos, costo_usd from auditoria_sondeos
         where corrida_id = ${e.corridaId} and tipo = 'prefijo'`;
      assertEquals([prefijo.estado, prefijo.tipo_error, prefijo.reintentos], ["error", "http_4xx", 0]);
      assertEquals(Number(prefijo.costo_usd ?? 0), 0);
      const [positivo] = await sql`
        select estado, tipo_error, reintentos from auditoria_sondeos
         where corrida_id = ${e.corridaId} and tipo = 'control_positivo'`;
      assertEquals([positivo.estado, positivo.tipo_error, positivo.reintentos], ["error", "http_5xx", 3]);
      const [recuerdo] = await sql`
        select estado, reintentos from auditoria_sondeos
         where corrida_id = ${e.corridaId} and tipo = 'recuerdo' order by reintentos desc limit 1`;
      assertEquals([recuerdo.estado, recuerdo.reintentos], ["ok", 2]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "con tokens null el costo guardado es la cota y el error es tokens_estimados",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador(() => respuestaOk({ tokensEntrada: null }));
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await ejecutarTodo(deps, e.corridaId);
      const filas = await sql`
        select estado, costo_usd, cota_usd, error from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      assert(filas.length > 0);
      let suma = 0;
      for (const f of filas) {
        assertEquals(f.estado, "ok");
        assertEquals(Number(f.costo_usd), Number(f.cota_usd));
        assertEquals(f.error, "tokens_estimados");
        suma += Number(f.costo_usd);
      }
      const [c] = await sql`select costo_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(Math.round(Number(c.costo_usd) * 1e6), Math.round(suma * 1e6));
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "dos lotes concurrentes no toman el mismo sondeo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return respuestaOk();
      });
      const deps = depsConCliente(sql, e, cliente, { AUDITORIA_LOTE_MAX_SONDEOS: "5" });
      await prepararEjecucion(sql, deps, e);

      // sin pasar por el arriendo del motor: dos lotes con ids distintos a la vez
      for (let ronda = 0; ronda < 3; ronda++) {
        const a = await contextoDeLote(sql, e, deps);
        const b = await contextoDeLote(sql, e, deps);
        const [ra, rb] = await Promise.all([faseEjecutar.lote(a), faseEjecutar.lote(b)]);
        assertEquals(ra.conteo?.descartados, 0);
        assertEquals(rb.conteo?.descartados, 0);
      }
      const [total] =
        await sql`select count(*)::int as n from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      const claves = cliente.peticiones.map((p) => p.clave);
      assertEquals(new Set(claves).size, claves.length, "una clave se llamo mas de una vez");
      assertEquals(claves.length, total.n);
      for (const n of cliente.llamadasPorClave.values()) assertEquals(n, 1);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "repetir un lote no duplica costo ni resultados",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await ejecutarTodo(deps, e.corridaId);
      const llamadas = cliente.peticiones.length;
      const [antes] = await sql`select costo_usd from auditoria_corridas where id = ${e.corridaId}`;

      const ctx = await contextoDeLote(sql, e, deps);
      const r = await faseEjecutar.lote(ctx);
      assertEquals(r.conteo?.reservados, 0);
      assertEquals(cliente.peticiones.length, llamadas);

      // guardar de nuevo con el lote que ya escribio tampoco hace nada
      const [s] = await sql`
        select id, lote_id, costo_usd, respuesta from auditoria_sondeos
         where corrida_id = ${e.corridaId} limit 1`;
      const [g] = await sql`
        select auditoria_guardar_sondeo(${s.id}::uuid, ${s.lote_id}::uuid,
          ${JSON.stringify({ estado: "ok", respuesta: "otra", costo_usd: 1 })}::text::jsonb) as g`;
      assertEquals(g.g, false);
      const [despues] = await sql`select costo_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(despues.costo_usd, antes.costo_usd);
      const [igual] = await sql`select costo_usd, respuesta from auditoria_sondeos where id = ${s.id}`;
      assertEquals([igual.costo_usd, igual.respuesta], [s.costo_usd, s.respuesta]);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "una reserva vencida vuelve a pendiente y su cota pasa a costo_incierto_usd; un lote viejo no escribe",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);

      // un lote reserva un sondeo y "muere": la reserva vence
      const viejo = crypto.randomUUID();
      const [reservado] = await sql`
        select * from auditoria_reservar_sondeos(${e.corridaId}::uuid, ${viejo}::uuid, 1, 120, 'opt_in',
                                                 array['libre'])`;
      assertEquals(reservado.estado, "reservado");
      await sql`update auditoria_sondeos set reservado_hasta = now() - interval '1 second'
                 where id = ${reservado.id}`;

      // el siguiente lote la devuelve a pendiente (cota a costo_incierto) y la vuelve a reservar
      const motor = crearMotor(deps);
      const r = await motor.avanzar(e.corridaId);
      assertEquals(r.conteo.descartados, 0);
      const [c] = await sql`select costo_incierto_usd from auditoria_corridas where id = ${e.corridaId}`;
      assertEquals(Number(c.costo_incierto_usd), Number(reservado.cota_usd));
      const [s] =
        await sql`select estado, intentos, lote_id from auditoria_sondeos where id = ${reservado.id}`;
      assertEquals([s.estado, s.intentos], ["ok", 2]);
      assertNotEquals(s.lote_id, viejo);
      assertEquals(cliente.llamadasPorClave.get(reservado.clave_idempotencia), 1);

      // el lote viejo despierta tarde: no escribe
      const [g] = await sql`
        select auditoria_guardar_sondeo(${reservado.id}::uuid, ${viejo}::uuid,
          ${JSON.stringify({ estado: "ok", respuesta: "tarde", costo_usd: 0.5 })}::text::jsonb) as g`;
      assertEquals(g.g, false);
      const [despues] = await sql`select respuesta from auditoria_sondeos where id = ${reservado.id}`;
      assertNotEquals(despues.respuesta, "tarde");
      const [k] = await sql`select costo_usd from auditoria_corridas where id = ${e.corridaId}`;
      assert(Number(k.costo_usd) < 0.5);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "con un presupuesto bajo quedan sondeos sin reservar y el gasto queda dentro del presupuesto",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      const presupuesto = 0.002; // la cota de cada sondeo ronda 0.0006: caben 3
      await sql`update auditoria_corridas set presupuesto_max_usd = ${presupuesto} where id = ${e.corridaId}`;

      await ejecutarTodo(deps, e.corridaId);

      const [c] = await sql`
        select costo_usd, costo_incierto_usd, fase from auditoria_corridas where id = ${e.corridaId}`;
      assert(Number(c.costo_usd) + Number(c.costo_incierto_usd) <= presupuesto);
      assert(Number(c.costo_usd) > 0);
      assertEquals(c.fase, "validar"); // nada mas cabe: la fase termina y cerrar decidira el estado
      const [estados] = await sql`
        select count(*) filter (where estado = 'ok')::int as ok,
               count(*) filter (where estado = 'pendiente')::int as pendientes,
               count(*) filter (where estado = 'reservado')::int as reservados
          from auditoria_sondeos where corrida_id = ${e.corridaId}`;
      assert(estados.ok > 0 && estados.pendientes > 0, "debian quedar sondeos sin reservar");
      assertEquals(estados.reservados, 0);
      assertEquals(cliente.peticiones.length, estados.ok);
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});

Deno.test({
  name: "una obra que pierde el consentimiento antes de reservar se omite y no se llama al modelo",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const e = await crearEscenarioFases(sql);
    try {
      const cliente = new Registrador();
      const deps = depsConCliente(sql, e, cliente);
      await prepararEjecucion(sql, deps, e);
      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${e.creadorId}`;
      await ejecutarTodo(deps, e.corridaId);
      const omitidos = await sql`
        select omitido_motivo from auditoria_sondeos
         where corrida_id = ${e.corridaId} and estado = 'omitido'`;
      assertEquals(omitidos.length, 3);
      for (const o of omitidos) assertEquals(o.omitido_motivo, "sin_consentimiento");
      for (const p of cliente.peticiones) {
        assert(p.tipo === "control_negativo" || p.tipo === "control_positivo", `se llamo con ${p.tipo}`);
      }
    } finally {
      await borrarEscenarioFases(sql, e);
      await sql.end();
    }
  },
});
