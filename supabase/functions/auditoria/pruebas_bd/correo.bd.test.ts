// T22 · Correo mensual (design §10, §12; R9). Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { crearTokenBaja, INTENTOS_MAX_ENVIO, prepararLote, registrarResultado } from "../envios.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { borrarInformeSintetico, crearInformeSintetico } from "./ayudas/informe.ts";
import { llamar } from "./ayudas/corridas.ts";
import { conectar, hexAleatorio, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };
type Cuerpo = Record<string, unknown>;
const PATRON_SECRETO = /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/;

function manejador(sql: Sql, cambios: Record<string, string> = {}) {
  const config = configDePrueba(cambios);
  const base = depsDePrueba(sql, "sin-modelo", config);
  return crearManejador({
    resultadoConfig: { config, faltantes: [], invalidas: [] },
    sql,
    motor: { fabricaSembrador: base.fabricaSembrador, salidaRegistro: () => {} },
  });
}

async function ponerCorreo(sql: Sql, creadorId: string): Promise<string> {
  const correo = `titular.${hexAleatorio(5)}@ejemplo-prueba.org`;
  await sql`update creadores set email = ${correo} where id = ${creadorId}`;
  return correo;
}

Deno.test({
  name: "lote real: solo van los elegibles, un envio por titular y periodo, y el correo no lleva secretos",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const inf = await crearInformeSintetico(sql, { nTitulares: 5, nObras: 2, nModelos: 2 });
    try {
      const [t0, t1, t2, t3, t4] = inf.titulares;
      const correo0 = await ponerCorreo(sql, t0.creadorId);
      await ponerCorreo(sql, t1.creadorId);
      await sql`update auditoria_preferencias set correo_activo = false where creador_id = ${t1.creadorId}`;
      await sql`update creadores set email = null where id = ${t2.creadorId}`;
      await ponerCorreo(sql, t3.creadorId);
      await sql`update auditoria_preferencias set auditoria_activa = false where creador_id = ${t3.creadorId}`;
      const correo4 = await ponerCorreo(sql, t4.creadorId);
      await sql`update auditoria_preferencias set idioma_informe = 'en' where creador_id = ${t4.creadorId}`;

      const h = manejador(sql);
      const r = await llamar(h, "POST", "/auditoria/envios/lote", {
        periodo: inf.periodo,
        modo: "real",
        max: 10,
      });
      assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
      const envios = r.cuerpo.envios as Cuerpo[];
      assertEquals(envios.length, 2);
      const destinos = envios.map((e) => e.destinatario).sort();
      assertEquals(destinos, [correo0, correo4].sort());
      assertEquals(r.cuerpo.pendientes, 0);

      const filas =
        await sql`select creador_id, estado from auditoria_envios where corrida_id = ${inf.corridaId}`;
      assertEquals(filas.length, 2);
      for (const f of filas) assertEquals(f.estado, "reservado");

      const e0 = envios.find((e) => e.destinatario === correo0)!;
      const e4 = envios.find((e) => e.destinatario === correo4)!;
      assertEquals(e0.para_operador, false);
      assert(String(e0.asunto).includes(inf.periodo));
      assert(String(e0.asunto).startsWith("Tu informe de auditoría"));
      assert(String(e4.asunto).startsWith("Your ECO audit report"));
      const cuerpo0 = String(e0.cuerpo);
      assert(
        cuerpo0.includes("No encontrar nada no prueba que no hayan usado la obra."),
        "falta el limite 7",
      );
      assert(cuerpo0.includes("Es evidencia probabilística"), "falta el limite 4");
      assert(cuerpo0.includes("http://localhost:3000"), "falta el enlace al panel");
      assert(cuerpo0.includes(`/auditoria/baja?t=${t0.creadorId}.`), "falta el enlace de baja");
      assert(cuerpo0.includes("Modo: real"));
      for (const e of envios) {
        const texto = `${e.asunto}\n${e.cuerpo}`;
        assert(
          !PATRON_SECRETO.test(String(e.cuerpo).replace(/[0-9a-f]{64}/g, "")),
          "parece un secreto de canario",
        );
        for (const prohibido of ["otro-secreto-falso", "secreto-falso-largo", "llave-falsa"]) {
          assert(!texto.includes(prohibido), `el correo contiene ${prohibido}`);
        }
        assert(!texto.includes("{") || !/\{[a-z_]+\}/.test(texto), "quedo un marcador sin sustituir");
      }

      // repetir el lote no devuelve nada ni crea filas nuevas: un solo envio por (titular, periodo, modo)
      const r2 = await llamar(h, "POST", "/auditoria/envios/lote", { periodo: inf.periodo, modo: "real" });
      assertEquals((r2.cuerpo.envios as Cuerpo[]).length, 0);
      const [n] =
        await sql`select count(*)::int as n from auditoria_envios where corrida_id = ${inf.corridaId}`;
      assertEquals(n.n, 2);
      const unico = await sql`
        select creador_id, count(*)::int as n from auditoria_envios where corrida_id = ${inf.corridaId}
         group by creador_id having count(*) > 1`;
      assertEquals(unico.length, 0);
    } finally {
      await borrarInformeSintetico(sql, inf);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "resultado: enviado no se reenvia; un fallo programa reintento con espera; agotados los intentos queda fallido sin bloquear a otros",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const inf = await crearInformeSintetico(sql, { nTitulares: 2, nObras: 1, nModelos: 1 });
    try {
      await ponerCorreo(sql, inf.titulares[0].creadorId);
      await ponerCorreo(sql, inf.titulares[1].creadorId);
      const config = configDePrueba();
      const h = manejador(sql);
      const peticion = { periodo: inf.periodo, modo: "real" as const, max: 10 };
      const t0 = new Date("2030-01-01T10:00:00Z");
      const lote = await prepararLote(sql, config, peticion, () => t0);
      assertEquals(lote.envios.length, 2);
      const [uno, dos] = lote.envios[0].destinatario !== null
        ? [lote.envios[0], lote.envios[1]]
        : [lote.envios[1], lote.envios[0]];

      // el segundo se envia bien
      const ok = await llamar(h, "POST", `/auditoria/envios/${dos.id}/resultado`, { ok: true });
      assertEquals([ok.status, ok.cuerpo.estado, ok.cuerpo.intentos], [200, "enviado", 1]);
      const ok2 = await llamar(h, "POST", `/auditoria/envios/${dos.id}/resultado`, { ok: true });
      assertEquals([ok2.cuerpo.estado, ok2.cuerpo.intentos], ["enviado", 1]);
      // un resultado de fallo tardio sobre uno enviado no lo cambia
      const tarde = await llamar(h, "POST", `/auditoria/envios/${dos.id}/resultado`, {
        ok: false,
        error: "tarde",
      });
      assertEquals(tarde.cuerpo.estado, "enviado");

      // el primero falla: pendiente con espera creciente
      const f1 = await llamar(h, "POST", `/auditoria/envios/${uno.id}/resultado`, {
        ok: false,
        error: `fallo SMTP para ${uno.destinatario}`,
      });
      assertEquals([f1.status, f1.cuerpo.estado, f1.cuerpo.intentos], [200, "pendiente", 1]);
      const [fila] =
        await sql`select error, siguiente_intento_en > now() as futuro from auditoria_envios where id = ${uno.id}`;
      assertEquals(fila.futuro, true);
      assert(!String(fila.error).includes("@"));

      // reanudar ahora no reenvia ni al enviado ni al que espera
      const ahora = await prepararLote(sql, config, peticion);
      assertEquals(ahora.envios.length, 0);
      // pasado el plazo (reloj inyectado) solo vuelve el que fallo
      const manana = new Date(Date.now() + 86400_000);
      const luego = await prepararLote(sql, config, peticion, () => manana);
      assertEquals(luego.envios.length, 1);
      assertEquals(luego.envios[0].id, uno.id);

      // agotar intentos: queda fallido y no vuelve a salir
      let ultimo: Cuerpo = {};
      for (let i = 2; i <= INTENTOS_MAX_ENVIO; i++) {
        ultimo = (await llamar(h, "POST", `/auditoria/envios/${uno.id}/resultado`, { ok: false, error: "x" }))
          .cuerpo;
      }
      assertEquals([ultimo.estado, ultimo.intentos], ["fallido", INTENTOS_MAX_ENVIO]);
      const mucho = await prepararLote(sql, config, peticion, () => new Date(Date.now() + 30 * 86400_000));
      assertEquals(mucho.envios.length, 0);
      const [e2] = await sql`select estado from auditoria_envios where id = ${dos.id}`;
      assertEquals(e2.estado, "enviado");

      assertEquals(
        (await llamar(h, "POST", `/auditoria/envios/${crypto.randomUUID()}/resultado`, { ok: true })).status,
        404,
      );
      assertEquals((await llamar(h, "POST", "/auditoria/envios/xx/resultado", { ok: true })).status, 400);
      assertEquals((await llamar(h, "POST", `/auditoria/envios/${uno.id}/resultado`, {})).status, 400);
    } finally {
      await borrarInformeSintetico(sql, inf);
      await sql.end();
    }
  },
});

Deno.test({
  name: "reanudar: una reserva vencida vuelve al lote y lo enviado no",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const inf = await crearInformeSintetico(sql, { nTitulares: 3, nObras: 1, nModelos: 1 });
    try {
      for (const t of inf.titulares) await ponerCorreo(sql, t.creadorId);
      const config = configDePrueba();
      const p = { periodo: inf.periodo, modo: "real" as const, max: 2 };
      const a = await prepararLote(sql, config, p);
      assertEquals(a.envios.length, 2);
      assertEquals(a.pendientes, 1);
      await registrarResultado(sql, a.envios[0].id, true, null);
      // el workflow murio con el segundo reservado: la reserva vence
      await sql`update auditoria_envios set reservado_hasta = now() - interval '1 minute' where id = ${
        a.envios[1].id
      }`;
      const [resto] = await sql`
        select id from auditoria_envios where estado = 'pendiente' and corrida_id = ${inf.corridaId}`;
      const b = await prepararLote(sql, config, p);
      const ids = b.envios.map((e) => e.id).sort();
      const esperados = [a.envios[1].id, resto.id as string].sort();
      assertEquals(ids, esperados);
      assert(!ids.includes(a.envios[0].id));
    } finally {
      await borrarInformeSintetico(sql, inf);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "modo simulado: un solo correo, solo al operador y rotulado SIMULACION; en produccion sin bandera responde 400",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const inf = await crearInformeSintetico(sql, { modo: "simulado", nTitulares: 3, nObras: 1, nModelos: 1 });
    try {
      for (const t of inf.titulares) await ponerCorreo(sql, t.creadorId);
      const h = manejador(sql);
      const r = await llamar(h, "POST", "/auditoria/envios/lote", { periodo: inf.periodo, modo: "simulado" });
      assertEquals(r.status, 200, JSON.stringify(r.cuerpo));
      const envios = r.cuerpo.envios as Cuerpo[];
      assertEquals(envios.length, 1);
      assertEquals([envios[0].para_operador, envios[0].destinatario], [true, null]);
      assert(String(envios[0].asunto).startsWith("SIMULACION"));
      assert(String(envios[0].cuerpo).startsWith("SIMULACION"));
      assert(!String(envios[0].cuerpo).includes("/baja?t="));
      const filas = await sql`select creador_id from auditoria_envios where corrida_id = ${inf.corridaId}`;
      assertEquals(filas.length, 1);
      assertEquals(filas[0].creador_id, null);

      const hProd = manejador(sql, { ECO_ENTORNO: "produccion" });
      const p = await llamar(hProd, "POST", "/auditoria/envios/lote", {
        periodo: inf.periodo,
        modo: "simulado",
      });
      assertEquals([p.status, (p.cuerpo.error as Cuerpo).codigo], [400, "modo_no_permitido"]);
      const hProdOk = manejador(sql, { ECO_ENTORNO: "produccion", ECO_PERMITIR_SIMULADO: "true" });
      const q = await llamar(hProdOk, "POST", "/auditoria/envios/lote", {
        periodo: inf.periodo,
        modo: "simulado",
      });
      assertEquals(q.status, 200);

      // validaciones
      assertEquals((await llamar(h, "POST", "/auditoria/envios/lote", { modo: "otro" })).status, 400);
      assertEquals((await llamar(h, "POST", "/auditoria/envios/lote", { periodo: "2026-13" })).status, 400);
      assertEquals((await llamar(h, "POST", "/auditoria/envios/lote", { max: 0 })).status, 400);
      const sinCorrida = await llamar(h, "POST", "/auditoria/envios/lote", {
        periodo: "1999-01",
        modo: "real",
      });
      assertEquals([sinCorrida.status, sinCorrida.cuerpo.corrida, sinCorrida.cuerpo.envios], [200, null, []]);
    } finally {
      await borrarInformeSintetico(sql, inf);
      await sql.end();
    }
  },
});

Deno.test({
  name:
    "baja: el token firmado pone correo_activo = false, conserva el consentimiento y cancela envios; token malo da 400",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const inf = await crearInformeSintetico(sql, { nTitulares: 2, nObras: 1, nModelos: 1 });
    try {
      const [a, b] = inf.titulares;
      await ponerCorreo(sql, a.creadorId);
      await ponerCorreo(sql, b.creadorId);
      const config = configDePrueba();
      const h = manejador(sql);
      // una baja sin llave de ingesta: la ruta es publica
      const pedir = async (t: string | null) =>
        await h(new Request(`http://localhost/functions/v1/auditoria/baja${t === null ? "" : `?t=${t}`}`));

      const lote = await prepararLote(sql, config, { periodo: inf.periodo, modo: "real", max: 10 });
      assertEquals(lote.envios.length, 2);
      const ahora = Date.now() / 1000;
      const token = await crearTokenBaja(a.creadorId, config.secretoBaja, ahora);

      assertEquals((await pedir(null)).status, 400);
      assertEquals((await pedir("basura")).status, 400);
      const ajeno = await crearTokenBaja(a.creadorId, "otro-secreto-que-no-es", ahora);
      assertEquals((await pedir(ajeno)).status, 400);
      const vencido = await crearTokenBaja(a.creadorId, config.secretoBaja, ahora - 61 * 86400);
      assertEquals((await pedir(vencido)).status, 400);
      const [antes] =
        await sql`select correo_activo from auditoria_preferencias where creador_id = ${a.creadorId}`;
      assertEquals(antes.correo_activo, true);

      const r = await pedir(token);
      assertEquals(r.status, 200);
      const [pref] =
        await sql`select correo_activo, auditoria_activa from auditoria_preferencias where creador_id = ${a.creadorId}`;
      assertEquals([pref.correo_activo, pref.auditoria_activa], [false, true]);
      const [otra] =
        await sql`select correo_activo from auditoria_preferencias where creador_id = ${b.creadorId}`;
      assertEquals(otra.correo_activo, true);
      // repetir es inocuo
      assertEquals((await pedir(token)).status, 200);
      // el envio que estaba reservado para quien se dio de baja queda omitido y ya no sale
      const [env] = await sql`select estado from auditoria_envios where creador_id = ${a.creadorId}`;
      assertEquals(env.estado, "omitido");
      await sql`update auditoria_envios set reservado_hasta = now() - interval '1 minute' where creador_id = ${b.creadorId}`;
      const despues = await prepararLote(sql, config, { periodo: inf.periodo, modo: "real", max: 10 });
      for (const e of despues.envios) assertNotEquals(e.destinatario, null);
      assertEquals(despues.envios.length, 1);

      // titular inexistente con firma valida: 404
      const fantasma = await crearTokenBaja(crypto.randomUUID(), config.secretoBaja, ahora);
      assertEquals((await pedir(fantasma)).status, 404);

      // un titular sin fila de preferencias conserva el consentimiento por defecto (opt_in) al darse de baja
      await sql`delete from auditoria_preferencias where creador_id = ${b.creadorId}`;
      const tb = await crearTokenBaja(b.creadorId, config.secretoBaja, ahora);
      assertEquals((await pedir(tb)).status, 200);
      const [pb] =
        await sql`select correo_activo, auditoria_activa from auditoria_preferencias where creador_id = ${b.creadorId}`;
      assertEquals([pb.correo_activo, pb.auditoria_activa], [false, false]);
    } finally {
      await borrarInformeSintetico(sql, inf);
      await sql.end();
    }
  },
});
