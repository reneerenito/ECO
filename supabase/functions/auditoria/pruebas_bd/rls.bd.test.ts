// T13 · RLS de las tablas de auditoria, por PostgREST con el JWT de 3 titulares (design §5.2; R7.4–7.6).
// Requiere BD_PRUEBAS_URL y la API local de Supabase; sin ellas se salta.
import { assert, assertEquals } from "@std/assert";
import {
  type ApiLocal,
  cargarApi,
  crearUsuarioConSesion,
  rest,
  type UsuarioConSesion,
} from "./ayudas/api.ts";
import { conectar, hexAleatorio, periodoDePrueba, SIN_BD } from "./ayudas/bd.ts";
import { borrarInformeSintetico, crearInformeSintetico } from "./ayudas/informe.ts";

const api: ApiLocal | null = SIN_BD ? null : await cargarApi();
const opciones = { ignore: api === null, sanitizeResources: false, sanitizeOps: false };

// Columnas concedidas a `authenticated` en auditoria_resultados (docs/auditoria/informe-contrato.md y
// contexto-para-p3.md §5).
const COLUMNAS =
  "id,corrida_id,obra_id,modelo_id,prueba,n_sondeos,k_detecciones,p_crudo,p_ajustado,nivel,version_metodologia,evaluado_en";

type Filas = Record<string, unknown>[];

function filas(r: { cuerpo: unknown }): Filas {
  assert(Array.isArray(r.cuerpo), `se esperaba una lista y llego ${JSON.stringify(r.cuerpo)}`);
  return r.cuerpo as Filas;
}

Deno.test({
  name: "RLS con 3 titulares: cada uno ve solo sus resultados publicados reales",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const usuarios: UsuarioConSesion[] = [];
    for (let i = 0; i < 3; i++) usuarios.push(await crearUsuarioConSesion(api!));
    const publicada = await crearInformeSintetico(sql, {
      nTitulares: 3,
      nObras: 2,
      nModelos: 2,
      usuarios: usuarios.map((u) => u.userId),
    });
    const extra: string[] = [];
    try {
      const [a, b, c] = publicada.titulares;
      // corrida simulada y corrida real sin publicar, ambas con resultados de A y B
      for (const [modo, fase] of [["simulado", "terminada"], ["real", "ejecutar"]] as const) {
        const [k] = await sql`
          insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                          presupuesto_max_usd, pct_max_por_titular, fase, estado)
          values (${periodoDePrueba()}, ${modo}, 0.01, 1, ${hexAleatorio()}, '1.0.0', 2, 100, ${fase},
                  ${fase === "terminada" ? "completada" : "en_curso"}) returning id`;
        extra.push(k.id);
        for (const t of [a, b]) {
          await sql`
            insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                              version_metodologia, nivel)
            values (${k.id}, ${modo}, ${t.creadorId}, ${t.obras[0]}, ${
            publicada.modelos[0].id
          }, 'exacta', '1.0.0',
                    'sin_hallazgos')`;
        }
      }
      // una corrida real terminada pero NO publicada (visible_titular = false)
      const [np] = await sql`
        insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                        presupuesto_max_usd, pct_max_por_titular, fase, estado)
        values (${periodoDePrueba()}, 'real', 0.01, 1, ${hexAleatorio()}, '1.0.0', 2, 100, 'publicar', 'completada')
        returning id`;
      extra.push(np.id);
      await sql`
        insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                          version_metodologia, nivel)
        values (${np.id}, 'real', ${c.creadorId}, ${c.obras[0]}, ${
        publicada.modelos[0].id
      }, 'exacta', '1.0.0',
                'sin_hallazgos')`;

      const titulares = [a, b, c];
      for (let i = 0; i < 3; i++) {
        const r = await rest(api!, "GET", `/auditoria_resultados?select=${COLUMNAS}`, usuarios[i].token);
        assertEquals(r.status, 200);
        const propias = filas(r);
        // solo la corrida real publicada: 2 obras x 2 modelos; nada simulado ni sin publicar
        assertEquals(propias.length, 4, `titular ${i}`);
        const suyas = new Set(titulares[i].obras);
        for (const f of propias) {
          assert(suyas.has(f.obra_id as string), "fila de otro titular");
          assertEquals(f.corrida_id, publicada.corridaId);
        }
        // las obras de otro titular no se pueden pedir ni con filtro explicito
        const otro = titulares[(i + 1) % 3];
        const cruce = await rest(
          api!,
          "GET",
          `/auditoria_resultados?select=id&obra_id=in.(${otro.obras.join(",")})`,
          usuarios[i].token,
        );
        assertEquals(filas(cruce), []);
      }

      // `select *` da permission denied; las columnas no concedidas tampoco se leen
      const todo = await rest(api!, "GET", "/auditoria_resultados?select=*", usuarios[0].token);
      assertEquals(todo.status, 403);
      assertEquals((todo.cuerpo as { code: string }).code, "42501");
      for (const columna of ["creador_id", "modo", "visible_titular", "log_p_crudo", "auditoria_id"]) {
        const r = await rest(api!, "GET", `/auditoria_resultados?select=${columna}`, usuarios[0].token);
        assertEquals([r.status, (r.cuerpo as { code: string }).code], [403, "42501"], columna);
      }
      // un titular no puede escribir resultados
      const escribir = await rest(
        api!,
        "PATCH",
        `/auditoria_resultados?id=eq.${crypto.randomUUID()}`,
        usuarios[0].token,
        { nivel: "evidencia" },
      );
      assertEquals(escribir.status, 403);
      const insertar = await rest(api!, "POST", "/auditoria_resultados", usuarios[0].token, {
        corrida_id: publicada.corridaId,
      });
      assertEquals(insertar.status, 403);
      // las filas siguen siendo las mismas en la base
      const [n] = await sql`select count(*)::int as n from auditoria_resultados where nivel = 'evidencia'
                             and corrida_id = ${publicada.corridaId}`;
      assertEquals(n.n, 1);
    } finally {
      await sql`delete from auditoria_corridas where id = any(${extra}::uuid[])`;
      await borrarInformeSintetico(sql, publicada);
      await sql.end();
    }
  },
});

Deno.test({
  name: "RLS: las preferencias solo son propias y se escriben solo con las columnas permitidas",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const usuarios: UsuarioConSesion[] = [];
    for (let i = 0; i < 3; i++) usuarios.push(await crearUsuarioConSesion(api!));
    const f = await crearInformeSintetico(sql, {
      nTitulares: 3,
      nObras: 1,
      nModelos: 1,
      usuarios: usuarios.map((u) => u.userId),
    });
    try {
      const [a, b] = f.titulares;
      // cada titular ve una sola fila: la suya
      for (let i = 0; i < 3; i++) {
        const r = await rest(api!, "GET", "/auditoria_preferencias?select=*", usuarios[i].token);
        assertEquals(r.status, 200);
        const propias = filas(r);
        assertEquals(propias.length, 1);
        assertEquals(propias[0].creador_id, f.titulares[i].creadorId);
      }
      // upsert de la propia
      const propio = await rest(
        api!,
        "POST",
        "/auditoria_preferencias?on_conflict=creador_id",
        usuarios[0].token,
        { creador_id: a.creadorId, auditoria_activa: false, correo_activo: false },
        { prefer: "resolution=merge-duplicates,return=representation" },
      );
      assert(propio.status === 200 || propio.status === 201, JSON.stringify(propio.cuerpo));
      assertEquals(filas(propio)[0].auditoria_activa, false);
      // la de otro: el upsert se rechaza y el cambio por filtro no afecta filas
      const ajena = await rest(
        api!,
        "POST",
        "/auditoria_preferencias?on_conflict=creador_id",
        usuarios[0].token,
        { creador_id: b.creadorId, auditoria_activa: false },
        { prefer: "resolution=merge-duplicates" },
      );
      assertEquals(ajena.status, 403);
      const parche = await rest(
        api!,
        "PATCH",
        `/auditoria_preferencias?creador_id=eq.${b.creadorId}`,
        usuarios[0].token,
        { auditoria_activa: false },
        { prefer: "return=representation" },
      );
      assertEquals(filas(parche), []);
      const [pb] =
        await sql`select auditoria_activa from auditoria_preferencias where creador_id = ${b.creadorId}`;
      assertEquals(pb.auditoria_activa, true);
      // columnas reservadas: permission denied
      const reservada = await rest(
        api!,
        "PATCH",
        `/auditoria_preferencias?creador_id=eq.${a.creadorId}`,
        usuarios[0].token,
        { auditar_prohibidas: true },
      );
      assertEquals([reservada.status, (reservada.cuerpo as { code: string }).code], [403, "42501"]);
      // no se puede borrar
      const borrar = await rest(
        api!,
        "DELETE",
        `/auditoria_preferencias?creador_id=eq.${a.creadorId}`,
        usuarios[0].token,
      );
      assertEquals(borrar.status, 403);
    } finally {
      await borrarInformeSintetico(sql, f);
      await sql.end();
    }
  },
});

const TABLAS_CERRADAS = [
  "auditoria_canarios",
  "auditoria_sondeos",
  "auditoria_corridas",
  "auditoria_modelos",
  "auditoria_plantillas",
  "auditoria_envios",
  "auditoria_alertas",
  "auditoria_metricas", // la vista llega en T21; mientras no exista, tampoco se puede leer (404)
];

Deno.test({
  name:
    "RLS: authenticated no lee canarios, sondeos, corridas, modelos, plantillas, envios, alertas ni metricas; anon no ve nada",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const usuario = await crearUsuarioConSesion(api!);
    const f = await crearInformeSintetico(sql, {
      nTitulares: 1,
      nObras: 1,
      nModelos: 1,
      usuarios: [usuario.userId],
    });
    try {
      for (const tabla of TABLAS_CERRADAS) {
        for (const token of [usuario.token, null]) {
          const r = await rest(api!, "GET", `/${tabla}?select=*`, token);
          assert(!Array.isArray(r.cuerpo), `${tabla} (${token ? "authenticated" : "anon"}) devolvio filas`);
          assert([401, 403, 404].includes(r.status), `${tabla} respondio ${r.status}`);
        }
      }
      // anon tampoco ve resultados ni preferencias
      for (const ruta of [`/auditoria_resultados?select=${COLUMNAS}`, "/auditoria_preferencias?select=*"]) {
        const r = await rest(api!, "GET", ruta, null);
        assert(!Array.isArray(r.cuerpo) && [401, 403].includes(r.status), `${ruta}: ${r.status}`);
      }
      // authenticated no ejecuta las funciones auditoria_* por RPC
      for (
        const funcion of ["auditoria_preregistrar", "auditoria_consentimiento", "auditoria_publicar_corrida"]
      ) {
        const r = await rest(api!, "POST", `/rpc/${funcion}`, usuario.token, {});
        assert(!Array.isArray(r.cuerpo) && r.status >= 400, `${funcion} respondio ${r.status}`);
      }
      // las tablas de P1 siguen siendo legibles como antes: el titular lee su obra
      const obras = await rest(api!, "GET", "/obras?select=id,titulo", usuario.token);
      assertEquals(filas(obras).length, 1);
    } finally {
      await borrarInformeSintetico(sql, f);
      await sql.end();
    }
  },
});
