// T26 · Corrección de alta_creador (design §16; R19). Cambio en una función de P1 hecho con una migración
// propia (20261210000600). Requiere BD_PRUEBAS_URL; sin ella se salta.
import { assert, assertEquals } from "@std/assert";
import { conectar, hexAleatorio, SIN_BD, type Sql } from "./ayudas/bd.ts";

const opciones = { ignore: SIN_BD, sanitizeResources: false, sanitizeOps: false };

function correo(): string {
  return `alta-${crypto.randomUUID()}@prueba.invalid`;
}

async function crearUsuario(sql: Sql, email: string, confirmado: boolean): Promise<string> {
  const id = crypto.randomUUID();
  await sql`
    insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data)
    values (${id}, ${email}, 'authenticated', 'authenticated', ${confirmado ? new Date() : null},
            ${JSON.stringify({ nombre: "Usuario de prueba" })}::text::jsonb)`;
  return id;
}

async function precargado(sql: Sql, email: string): Promise<string> {
  const [c] = await sql`
    insert into creadores (nombre, email) values (${"Precargado " + hexAleatorio(3)}, ${email}) returning id`;
  await sql`
    insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
    values (${c.id}, 'obra precargada', ${hexAleatorio()}, 'libre', 'lista', 0)`;
  return c.id;
}

async function titularDe(sql: Sql, userId: string) {
  const filas = await sql`select id, email from creadores where user_id = ${userId}`;
  return filas;
}

async function limpiar(sql: Sql, usuarios: string[], emails: string[]) {
  await sql`delete from creadores where user_id = any(${usuarios}::uuid[]) or email = any(${emails}::text[])`;
  await sql`delete from auth.users where id = any(${usuarios}::uuid[])`;
}

Deno.test({
  name: "caso 1: un usuario sin confirmar con el email de un titular precargado no lo toma",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const email = correo();
    const usuarios: string[] = [];
    try {
      const pre = await precargado(sql, email);
      const u = await crearUsuario(sql, email, false);
      usuarios.push(u);
      const propio = await titularDe(sql, u);
      assertEquals(propio.length, 1);
      assert(propio[0].id !== pre, "se enlazo al titular precargado");
      assertEquals(propio[0].email, null);
      const [p] = await sql`select user_id, email from creadores where id = ${pre}`;
      assertEquals([p.user_id, p.email], [null, email]);
    } finally {
      await limpiar(sql, usuarios, [email]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "caso 2: al confirmar el correo se enlaza el precargado y se borra el titular propio vacio",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const email = correo();
    const usuarios: string[] = [];
    try {
      const pre = await precargado(sql, email);
      const u = await crearUsuario(sql, email, false);
      usuarios.push(u);
      const [propio] = await titularDe(sql, u);
      await sql`update auth.users set email_confirmed_at = now() where id = ${u}`;
      const ahora = await titularDe(sql, u);
      assertEquals(ahora.length, 1);
      assertEquals([ahora[0].id, ahora[0].email], [pre, email]);
      const borrado = await sql`select 1 from creadores where id = ${propio.id}`;
      assertEquals(borrado.length, 0);
      // la obra del precargado queda con su titular, ahora enlazado
      const [o] = await sql`select count(*)::int as n from obras where creador_id = ${pre}`;
      assertEquals(o.n, 1);
      // un usuario creado ya confirmado tambien enlaza
      const email2 = correo();
      const pre2 = await precargado(sql, email2);
      const u2 = await crearUsuario(sql, email2, true);
      usuarios.push(u2);
      const [t2] = await titularDe(sql, u2);
      assertEquals(t2.id, pre2);
      await sql`delete from creadores where email = ${email2}`;
    } finally {
      await limpiar(sql, usuarios, [email]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "caso 3: si el titular propio ya tiene obras no se fusiona con el precargado",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const email = correo();
    const usuarios: string[] = [];
    try {
      const pre = await precargado(sql, email);
      const u = await crearUsuario(sql, email, false);
      usuarios.push(u);
      const [propio] = await titularDe(sql, u);
      await sql`
        insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
        values (${propio.id}, 'obra propia', ${hexAleatorio()}, 'libre', 'lista', 0)`;
      await sql`update auth.users set email_confirmed_at = now() where id = ${u}`;
      const ahora = await titularDe(sql, u);
      assertEquals([ahora.length, ahora[0].id, ahora[0].email], [1, propio.id, null]);
      const [p] = await sql`select user_id from creadores where id = ${pre}`;
      assertEquals(p.user_id, null);
    } finally {
      await limpiar(sql, usuarios, [email]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "caso 4: si el email ya es de otro usuario no se toca nada; si nadie lo tiene, va al titular propio",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    const email = correo();
    const usuarios: string[] = [];
    try {
      // un primer usuario confirmado sin titular precargado: su titular propio recibe el email
      const a = await crearUsuario(sql, email, true);
      usuarios.push(a);
      const [ta] = await titularDe(sql, a);
      assertEquals(ta.email, email);
      // un segundo usuario con el mismo email (otra identidad de Auth) no puede quedarse con ese titular
      const b = await crearUsuario(sql, email.replace("@", "+b@"), false);
      usuarios.push(b);
      await sql`
        select auditoria_enlazar_creador_confirmado(${b}::uuid, ${email}, 'otro')`;
      const [despuesA] = await sql`select user_id, email from creadores where id = ${ta.id}`;
      assertEquals([despuesA.user_id, despuesA.email], [a, email]);
      const tb = await titularDe(sql, b);
      assertEquals([tb.length, tb[0].email], [1, null]);
      // confirmar un usuario sin titular precargado pone el email en su titular propio
      const c = await crearUsuario(sql, correo(), false);
      usuarios.push(c);
      await sql`update auth.users set email_confirmed_at = now() where id = ${c}`;
      const [tc] = await titularDe(sql, c);
      assert(tc.email !== null && (tc.email as string).startsWith("alta-"));
      // reconfirmar (otro update) no cambia nada
      await sql`update auth.users set email_confirmed_at = now() where id = ${c}`;
      assertEquals((await titularDe(sql, c)).length, 1);
    } finally {
      await limpiar(sql, usuarios, [email]);
      await sql.end();
    }
  },
});

Deno.test({
  name: "las funciones nuevas solo las ejecuta service_role",
  ...opciones,
  fn: async () => {
    const sql = conectar();
    try {
      const filas = await sql`
        select p.proname,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
               has_function_privilege('service_role', p.oid, 'execute') as service_role
          from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in ('auditoria_enlazar_creador_confirmado', 'auditoria_al_confirmar_correo')`;
      assertEquals(filas.length, 2);
      for (const f of filas) assertEquals([f.anon, f.authenticated, f.service_role], [false, false, true]);
    } finally {
      await sql.end();
    }
  },
});
