// T7 · Sembrador de canarios con embedding inyectado (design §7.2 y §7.3, R1.3–R1.11).
// Requiere BD_PRUEBAS_URL. La prueba de humo con el embedding real de gte-small es T16.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { entropiaBits, generarSecreto, textoCanario } from "../canarios.ts";
import { comoVectorPg, type DatosCanario, SembradorFragmentos, SembradorSimulado } from "../sembrador.ts";
import {
  codigoDeError,
  conectar,
  crearObraConFragmentos,
  embeddingDePrueba,
  rpcPostgres,
  sha256Hex,
  SIN_BD,
  type Sql,
} from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

function datosCanario(titulo = "Obra de prueba"): DatosCanario {
  const secreto = generarSecreto();
  return {
    textoCanario: textoCanario(`Referencia de catálogo ECO de «${titulo}»:`, secreto),
    secreto,
    entropiaBits: entropiaBits(secreto),
    idioma: "es",
  };
}

async function crearTitular(sql: Sql): Promise<string> {
  const [c] = await sql`insert into creadores (nombre) values ('titular siembra') returning id`;
  return c.id;
}

async function borrarTitular(sql: Sql, creadorId: string, compradores: string[] = []): Promise<void> {
  await sql`delete from consultas where comprador_id = any(${compradores})`;
  await sql`delete from compradores where id = any(${compradores})`;
  await sql`delete from creadores where id = ${creadorId}`;
}

async function leerObra(sql: Sql, obraId: string) {
  const [o] = await sql`
    select hash_sha256, sellado_en, storage_path, titulo, regla, estado, num_fragmentos, canario, canario_insertado_en
      from obras where id = ${obraId}`;
  return o;
}

async function leerFragmento(sql: Sql, id: number) {
  const [f] = await sql`select contenido, embedding::text as embedding from fragmentos where id = ${id}`;
  return f;
}

/** Igual que el formato que devuelve pgvector al convertir a texto: "[a,b,...]" con float4. */
async function vectorEnBd(sql: Sql, vector: number[]): Promise<string> {
  const [v] = await sql`select ${comoVectorPg(vector)}::extensions.vector::text as t`;
  return v.t;
}

Deno.test({
  name: "sembrar anexa el canario al fragmento mediano, regenera el embedding y no toca hash ni sello",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 3);
      const antes = await leerObra(sql, obra.obraId);
      const sembrador = new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba);
      const datos = datosCanario();

      const r = await sembrador.sembrar(obra.obraId, datos);
      assertEquals(r.estado, "sembrado");
      assertEquals(r.fragmentoId, obra.fragmentos[1].id, "sin consultas se elige el de orden mediano");
      assertEquals(r.embeddingPendiente, false);

      const original = obra.fragmentos[1].contenido;
      const f = await leerFragmento(sql, obra.fragmentos[1].id);
      assertEquals(f.contenido, original + "\n\n" + datos.textoCanario);
      assertEquals(f.embedding, await vectorEnBd(sql, await embeddingDePrueba(f.contenido)));

      const otros = [obra.fragmentos[0], obra.fragmentos[2]];
      for (const otro of otros) {
        assertEquals(
          (await leerFragmento(sql, otro.id)).contenido,
          otro.contenido,
          "los demas fragmentos no cambian",
        );
      }

      const despues = await leerObra(sql, obra.obraId);
      assertEquals(despues.hash_sha256, antes.hash_sha256);
      assertEquals(despues.sellado_en.getTime(), antes.sellado_en.getTime());
      assertEquals(despues.storage_path, antes.storage_path);
      assertEquals([despues.titulo, despues.regla, despues.estado, despues.num_fragmentos], [
        antes.titulo,
        antes.regla,
        antes.estado,
        antes.num_fragmentos,
      ]);
      assertEquals(despues.canario, datos.textoCanario);
      assert(despues.canario_insertado_en instanceof Date);

      const [c] = await sql`
        select tipo, creador_id, siembra, sembrado, sembrado_en, fragmento_id, sufijo_anexado, hash_contenido_anterior,
               entropia_bits::int as bits
          from auditoria_canarios where id = ${r.canarioId}`;
      assertEquals([c.tipo, c.siembra, c.sembrado, c.creador_id], ["real", "servido", true, creadorId]);
      assertEquals(Number(c.fragmento_id), obra.fragmentos[1].id);
      assertEquals(c.sufijo_anexado, "\n\n" + datos.textoCanario);
      assertEquals(c.hash_contenido_anterior, await sha256Hex(original));
      assertEquals(c.bits, 80);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "con consultas se elige el fragmento mas servido",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    const [comprador] = await sql`insert into compradores (nombre) values ('comprador siembra') returning id`;
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 4);
      const servido = obra.fragmentos[3];
      for (let i = 0; i < 3; i++) {
        await sql`insert into consultas (comprador_id, obra_id, fragmento_id, resultado)
                  values (${comprador.id}, ${obra.obraId}, ${servido.id}, 'respondida')`;
      }
      await sql`insert into consultas (comprador_id, obra_id, fragmento_id, resultado)
                values (${comprador.id}, ${obra.obraId}, ${obra.fragmentos[0].id}, 'respondida')`;
      const r = await new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba).sembrar(
        obra.obraId,
        datosCanario(),
      );
      assertEquals(r.estado, "sembrado");
      assertEquals(r.fragmentoId, servido.id);
    } finally {
      await borrarTitular(sql, creadorId, [comprador.id]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "sembrar dos veces devuelve el existente sin duplicar el sufijo ni el canario",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 1);
      const sembrador = new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba);
      const primero = datosCanario();
      const r1 = await sembrador.sembrar(obra.obraId, primero);
      const r2 = await sembrador.sembrar(obra.obraId, datosCanario());
      assertEquals(r2.estado, "existente");
      assertEquals(r2.canarioId, r1.canarioId);
      assertEquals(r2.textoCanario, primero.textoCanario);
      const f = await leerFragmento(sql, obra.fragmentos[0].id);
      assertEquals(f.contenido, obra.fragmentos[0].contenido + "\n\n" + primero.textoCanario);
      const [n] = await sql`select count(*)::int as n from auditoria_canarios where obra_id = ${obra.obraId}`;
      assertEquals(n.n, 1);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "retirar restaura el contenido (mismo hash), el embedding y limpia obras.canario",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 3);
      const sembrador = new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba);
      const r = await sembrador.sembrar(obra.obraId, datosCanario());
      const original = obra.fragmentos[1].contenido;

      const retiro = await sembrador.retirar(obra.obraId);
      assertEquals(retiro.estado, "retirado");
      assertEquals(retiro.canarioId, r.canarioId);
      const f = await leerFragmento(sql, obra.fragmentos[1].id);
      assertEquals(f.contenido, original);
      assertEquals(await sha256Hex(f.contenido), await sha256Hex(original));
      assertEquals(f.embedding, await vectorEnBd(sql, await embeddingDePrueba(original)));
      const o = await leerObra(sql, obra.obraId);
      assertEquals([o.canario, o.canario_insertado_en], [null, null]);
      const [c] = await sql`select retirado_en, error from auditoria_canarios where id = ${r.canarioId}`;
      assert(c.retirado_en instanceof Date);
      assertEquals(c.error, null);

      assertEquals((await sembrador.retirar(obra.obraId)).estado, "sin_canario");
      // tras retirar se puede sembrar otro canario
      const nuevo = await sembrador.sembrar(obra.obraId, datosCanario());
      assertEquals(nuevo.estado, "sembrado");
      assertNotEquals(nuevo.canarioId, r.canarioId);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "retirar con contenido modificado da contenido_modificado y no escribe nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 1);
      const sembrador = new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba);
      const datos = datosCanario();
      await sembrador.sembrar(obra.obraId, datos);
      const id = obra.fragmentos[0].id;

      // caso 1: alguien editó el texto del fragmento (el sufijo sigue al final)
      const editado = "EDITADO " + obra.fragmentos[0].contenido + "\n\n" + datos.textoCanario;
      await sql`update fragmentos set contenido = ${editado} where id = ${id}`;
      const antes = await leerFragmento(sql, id);
      assertEquals((await sembrador.retirar(obra.obraId)).estado, "contenido_modificado");
      assertEquals(await leerFragmento(sql, id), antes);

      // caso 2: alguien quitó el sufijo
      await sql`update fragmentos set contenido = ${"otro texto"} where id = ${id}`;
      assertEquals((await sembrador.retirar(obra.obraId)).estado, "contenido_modificado");
      assertEquals((await leerFragmento(sql, id)).contenido, "otro texto");

      const o = await leerObra(sql, obra.obraId);
      assertEquals(o.canario, datos.textoCanario, "obras.canario sigue puesto: el canario no se retiro");
      const [c] = await sql`select retirado_en, error from auditoria_canarios where obra_id = ${obra.obraId}`;
      assertEquals([c.retirado_en, c.error], [null, "contenido_modificado"]);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "una siembra a medias se completa sin duplicar (muere tras preparar, o tras escribir el fragmento)",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const rpc = rpcPostgres(sql);
      const sembrador = new SembradorFragmentos(rpc, embeddingDePrueba);

      // A. muere justo después de preparar
      const a = await crearObraConFragmentos(sql, creadorId, 1);
      const datosA = datosCanario();
      const [prep] = await rpc("auditoria_siembra_preparar", {
        p_obra_id: a.obraId,
        p_texto_canario: datosA.textoCanario,
        p_secreto: datosA.secreto,
        p_entropia_bits: datosA.entropiaBits,
        p_idioma: "es",
      });
      assertEquals(prep.estado, "nuevo");
      const rA = await sembrador.sembrar(a.obraId, datosCanario());
      assertEquals([rA.estado, rA.reanudado, rA.canarioId], ["sembrado", true, prep.canario_id]);
      assertEquals(
        (await leerFragmento(sql, a.fragmentos[0].id)).contenido,
        a.fragmentos[0].contenido + "\n\n" + datosA.textoCanario,
        "se completa con el canario del primer intento",
      );

      // B. muere después de escribir el fragmento, antes de obras y del canario
      const b = await crearObraConFragmentos(sql, creadorId, 1);
      const datosB = datosCanario();
      const [prepB] = await rpc("auditoria_siembra_preparar", {
        p_obra_id: b.obraId,
        p_texto_canario: datosB.textoCanario,
        p_secreto: datosB.secreto,
        p_entropia_bits: datosB.entropiaBits,
        p_idioma: "es",
      });
      await sql`update fragmentos set contenido = contenido || ${String(prepB.sufijo)}, embedding = null
                 where id = ${b.fragmentos[0].id}`;
      const rB = await sembrador.sembrar(b.obraId, datosCanario());
      assertEquals([rB.estado, rB.reanudado], ["sembrado", true]);
      const fB = await leerFragmento(sql, b.fragmentos[0].id);
      assertEquals(
        fB.contenido,
        b.fragmentos[0].contenido + "\n\n" + datosB.textoCanario,
        "el sufijo aparece una vez",
      );
      assertEquals(fB.embedding, await vectorEnBd(sql, await embeddingDePrueba(fB.contenido)));
      assertEquals((await leerObra(sql, b.obraId)).canario, datosB.textoCanario);

      const [n] = await sql`select count(*)::int as n from auditoria_canarios where obra_id = any(${[
        a.obraId,
        b.obraId,
      ]})`;
      assertEquals(n.n, 2);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "si falla el embedding el canario queda sembrado con embedding null (para /obras/reindexar)",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 1);
      const falla = () => Promise.reject(new Error("Supabase.ai no disponible"));
      const r = await new SembradorFragmentos(rpcPostgres(sql), falla).sembrar(obra.obraId, datosCanario());
      assertEquals([r.estado, r.embeddingPendiente], ["sembrado", true]);
      assertEquals((await leerFragmento(sql, obra.fragmentos[0].id)).embedding, null);
      // un embedding de otra dimension tambien se trata como fallo
      const corto = () => Promise.resolve([0.1, 0.2]);
      const obra2 = await crearObraConFragmentos(sql, creadorId, 1);
      const r2 = await new SembradorFragmentos(rpcPostgres(sql), corto).sembrar(obra2.obraId, datosCanario());
      assertEquals([r2.estado, r2.embeddingPendiente], ["sembrado", true]);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "obras no sembrables se omiten con su motivo y sin escribir nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const sembrador = new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba);
      const audio = await crearObraConFragmentos(sql, creadorId, 1, { tipo: "audio" });
      const procesando = await crearObraConFragmentos(sql, creadorId, 1, { estado: "procesando" });
      const vacia = await crearObraConFragmentos(sql, creadorId, 0);
      const ajena = await crearObraConFragmentos(sql, creadorId, 1);
      await sql`update obras set canario = 'escrito por otro modulo' where id = ${ajena.obraId}`;
      const casos: Array<[string, string]> = [
        [audio.obraId, "obra_no_texto"],
        [procesando.obraId, "obra_no_lista"],
        [vacia.obraId, "sin_fragmentos"],
        [ajena.obraId, "canario_ajeno"],
        [crypto.randomUUID(), "obra_inexistente"],
      ];
      for (const [obraId, motivo] of casos) {
        const r = await sembrador.sembrar(obraId, datosCanario());
        assertEquals([r.estado, r.motivo], ["omitida", motivo]);
      }
      const [n] =
        await sql`select count(*)::int as n from auditoria_canarios where creador_id = ${creadorId}`;
      assertEquals(n.n, 0);
      assertEquals(
        (await leerFragmento(sql, audio.fragmentos[0].id)).contenido,
        audio.fragmentos[0].contenido,
      );
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "si el fragmento cambia entre preparar y aplicar no se escribe (control optimista)",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 1);
      const id = obra.fragmentos[0].id;
      // la funcion de embedding se usa para cambiar el fragmento justo antes de aplicar
      const entrometida = async (t: string) => {
        await sql`update fragmentos set contenido = 'cambiado por P1' where id = ${id}`;
        return await embeddingDePrueba(t);
      };
      const r = await new SembradorFragmentos(rpcPostgres(sql), entrometida).sembrar(
        obra.obraId,
        datosCanario(),
      );
      assertEquals(r.estado, "contenido_modificado");
      assertEquals((await leerFragmento(sql, id)).contenido, "cambiado por P1");
      assertEquals((await leerObra(sql, obra.obraId)).canario, null);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "sembrador simulado no escribe en fragmentos ni obras; una siembra servida lo reemplaza",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 2);
      const simulado = new SembradorSimulado(rpcPostgres(sql));
      const datos = datosCanario();
      const r = await simulado.sembrar(obra.obraId, datos);
      assertEquals(r.estado, "sembrado");
      for (const f of obra.fragmentos) assertEquals((await leerFragmento(sql, f.id)).contenido, f.contenido);
      assertEquals((await leerObra(sql, obra.obraId)).canario, null);
      const [c] =
        await sql`select siembra, sembrado, fragmento_id from auditoria_canarios where id = ${r.canarioId}`;
      assertEquals([c.siembra, c.sembrado, c.fragmento_id], ["simulada", true, null]);
      assertEquals((await simulado.sembrar(obra.obraId, datosCanario())).estado, "existente");

      const servido = await new SembradorFragmentos(rpcPostgres(sql), embeddingDePrueba).sembrar(
        obra.obraId,
        datosCanario(),
      );
      assertEquals(servido.estado, "sembrado");
      const [viejo] = await sql`select retirado_en from auditoria_canarios where id = ${r.canarioId}`;
      assert(viejo.retirado_en instanceof Date, "el canario simulado queda retirado");

      // retiro de un canario simulado: no toca fragmentos
      const otra = await crearObraConFragmentos(sql, creadorId, 1);
      await simulado.sembrar(otra.obraId, datosCanario());
      assertEquals((await simulado.retirar(otra.obraId)).estado, "retirado");
      assertEquals((await leerFragmento(sql, otra.fragmentos[0].id)).contenido, otra.fragmentos[0].contenido);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});

Deno.test({
  name: "las funciones de siembra validan el canario y solo las ejecuta service_role",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const creadorId = await crearTitular(sql);
    try {
      const obra = await crearObraConFragmentos(sql, creadorId, 1);
      const sinSecreto = codigoDeError(() =>
        sql`select * from auditoria_siembra_preparar(${obra.obraId}, 'texto sin el secreto', 'ABCDEFGHJKMNPQRS', 80, 'es')`
      );
      assertEquals(await sinSecreto, "22023");
      const funciones = await sql`
        select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as auth,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               has_function_privilege('service_role', p.oid, 'execute') as servicio
          from pg_proc p where p.pronamespace = 'public'::regnamespace
           and (p.proname like 'auditoria\\_siembra%' or p.proname like 'auditoria\\_retiro%') order by 1`;
      assertEquals(funciones.length, 6); // 5 de la migracion 0450 y auditoria_siembra_publicada (T34)
      for (const f of funciones) assertEquals([f.auth, f.anon, f.servicio], [false, false, true], f.proname);
    } finally {
      await borrarTitular(sql, creadorId);
      await sql.end();
    }
  },
});
