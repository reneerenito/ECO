// T34 · Modo `publicado` [EXTENSION] (design §7.3; R1.13). Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { crearManejador } from "../manejador.ts";
import { crearMotor } from "../fases/motor.ts";
import { configDePrueba, depsDePrueba } from "./ayudas/fases.ts";
import { avanzarHasta } from "./ayudas/fases.ts";
import {
  conectar,
  crearCorrida,
  crearObraConFragmentos,
  hexAleatorio,
  SIN_BD,
  type Sql,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

async function titularConUsuario(
  sql: Sql,
  modo: "publicado" | "servido",
): Promise<{ creadorId: string; userId: string }> {
  const userId = crypto.randomUUID();
  await sql`insert into auth.users (id, email, aud, role) values (${userId}, ${
    userId + "@prueba.invalid"
  }, 'authenticated', 'authenticated')`;
  const [c] = await sql`
    insert into creadores (nombre, user_id) values (${"titular publicado " + hexAleatorio(3)}, ${userId})
    on conflict (user_id) do update set nombre = excluded.nombre returning id`;
  await sql`insert into auditoria_preferencias (creador_id, auditoria_activa, modo_siembra) values (${c.id}, true, ${modo})`;
  return { creadorId: c.id, userId };
}

Deno.test({
  name:
    "modo publicado: la siembra real no toca fragmentos, escribe obras.canario y el dueno obtiene la nota; otro titular 403",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const dueno = await titularConUsuario(sql, "publicado");
    const otro = await titularConUsuario(sql, "servido");
    const corridaId = await crearCorrida(sql, { modo: "real" });
    try {
      const obra = await crearObraConFragmentos(sql, dueno.creadorId, 3, { regla: "de_pago" });
      await sql`update obras set idioma = 'en' where id = ${obra.obraId}`;
      const antes =
        await sql`select id, contenido, embedding is null as sin from fragmentos where obra_id = ${obra.obraId} order by id`;

      // fase sembrar de una corrida real
      const config = configDePrueba();
      const deps = depsDePrueba(sql, "sin-modelo", config);
      await avanzarHasta(crearMotor(deps), corridaId, sql, "planear");

      const [c] = await sql`
        select siembra, sembrado, fragmento_id, texto_canario, secreto from auditoria_canarios
         where obra_id = ${obra.obraId} and tipo = 'real' and retirado_en is null`;
      assertEquals([c.siembra, c.sembrado, c.fragmento_id], ["publicado", true, null]);
      const [o] = await sql`select canario, canario_insertado_en from obras where id = ${obra.obraId}`;
      assertEquals(o.canario, c.texto_canario);
      assert(o.canario_insertado_en !== null);
      const despues =
        await sql`select id, contenido, embedding is null as sin from fragmentos where obra_id = ${obra.obraId} order by id`;
      assertEquals(
        JSON.stringify(despues),
        JSON.stringify(antes),
        "la siembra publicada no escribe en fragmentos",
      );

      const tokens = new Map([["t-dueno", dueno.userId], ["t-otro", otro.userId]]);
      const h = crearManejador({
        resultadoConfig: { config, faltantes: [], invalidas: [] },
        sql,
        verificarJwt: (t) => Promise.resolve(tokens.get(t) ?? null),
        motor: { fabricaSembrador: deps.fabricaSembrador, salidaRegistro: () => {} },
      });
      const pedir = async (obraId: string, token: string | null) => {
        const r = await h(
          new Request(`http://localhost/functions/v1/auditoria/canarios/nota/${obraId}`, {
            headers: token === null ? {} : { authorization: `Bearer ${token}` },
          }),
        );
        return { status: r.status, cuerpo: await r.json() };
      };

      const ok = await pedir(obra.obraId, "t-dueno");
      assertEquals(ok.status, 200);
      assertEquals([ok.cuerpo.obra_id, ok.cuerpo.idioma, ok.cuerpo.canario], [
        obra.obraId,
        "en",
        c.texto_canario,
      ]);
      assert(String(ok.cuerpo.nota).startsWith("To audit"), "la nota va en el idioma de la obra");
      assert(String(ok.cuerpo.nota).includes(c.texto_canario));
      assert(!/\{[a-z_]+\}/.test(String(ok.cuerpo.nota)));

      assertEquals((await pedir(obra.obraId, "t-otro")).status, 403);
      assertEquals((await pedir(crypto.randomUUID(), "t-dueno")).status, 403);
      assertEquals((await pedir(obra.obraId, null)).status, 401);
      assertEquals((await pedir(obra.obraId, "desconocido")).status, 401);
      assertEquals((await pedir("no-uuid", "t-dueno")).status, 400);
      // con llave de ingesta y sin JWT tampoco: la nota es solo para el dueno
      const conLlave = await h(
        new Request(`http://localhost/functions/v1/auditoria/canarios/nota/${obra.obraId}`, {
          headers: { "x-eco-ingesta-key": "secreto-falso-largo" },
        }),
      );
      assertEquals(conLlave.status, 401);

      // obra del otro titular, servida: su dueno recibe 404 nota_no_disponible
      const obraServida = await crearObraConFragmentos(sql, otro.creadorId, 2, { regla: "libre" });
      const r404 = await pedir(obraServida.obraId, "t-otro");
      assertEquals([r404.status, r404.cuerpo.error.codigo], [404, "nota_no_disponible"]);

      // el retiro limpia obras.canario y no toca fragmentos
      const ret = await (await h(
        new Request("http://localhost/functions/v1/auditoria/canarios/retirar", {
          method: "POST",
          headers: { "x-eco-ingesta-key": "secreto-falso-largo", "content-type": "application/json" },
          body: JSON.stringify({ obra_id: obra.obraId }),
        }),
      )).json();
      assertEquals(ret.estado, "retirado");
      const [o2] = await sql`select canario from obras where id = ${obra.obraId}`;
      assertEquals(o2.canario, null);
      assertEquals((await pedir(obra.obraId, "t-dueno")).status, 404);
    } finally {
      await sql`delete from auditoria_corridas where id = ${corridaId}`;
      for (const t of [dueno, otro]) {
        await sql`delete from creadores where id = ${t.creadorId}`;
        await sql`delete from auth.users where id = ${t.userId}`;
      }
      await sql.end();
    }
  },
});
