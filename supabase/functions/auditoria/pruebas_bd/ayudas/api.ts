// Acceso a la API local de Supabase (PostgREST, Auth) para pruebas de RLS y de punta a punta.
// Toma las claves de las variables ECO_API_URL, ECO_ANON_KEY y ECO_SERVICE_ROLE_KEY o, si faltan, de
// `supabase status -o env`. Si no hay API local, `cargarApi` devuelve null y las pruebas se saltan.

export interface ApiLocal {
  url: string;
  anon: string;
  service: string;
}

export interface UsuarioConSesion {
  userId: string;
  correo: string;
  token: string;
}

function valorDe(salida: string, nombre: string): string | null {
  const m = salida.match(new RegExp(`^${nombre}="?([^"\\n]+)"?$`, "m"));
  return m ? m[1] : null;
}

export async function cargarApi(): Promise<ApiLocal | null> {
  let url = Deno.env.get("ECO_API_URL") ?? null;
  let anon = Deno.env.get("ECO_ANON_KEY") ?? null;
  let service = Deno.env.get("ECO_SERVICE_ROLE_KEY") ?? null;
  if (!url || !anon || !service) {
    try {
      const salida = await new Deno.Command("supabase", {
        args: ["status", "-o", "env"],
        stdout: "piped",
        stderr: "null",
      })
        .output();
      const texto = new TextDecoder().decode(salida.stdout);
      url = valorDe(texto, "API_URL");
      anon = valorDe(texto, "ANON_KEY");
      service = valorDe(texto, "SERVICE_ROLE_KEY");
    } catch {
      return null;
    }
  }
  if (!url || !anon || !service) return null;
  try {
    const r = await fetch(`${url}/auth/v1/health`, { headers: { apikey: anon } });
    await r.body?.cancel();
    if (!r.ok) return null;
  } catch {
    return null;
  }
  return { url, anon, service };
}

/** Crea un usuario confirmado con la API de administracion de Auth y abre su sesion. */
export async function crearUsuarioConSesion(api: ApiLocal): Promise<UsuarioConSesion> {
  const correo = `${crypto.randomUUID()}@prueba.invalid`;
  const clave = `Clave-${crypto.randomUUID()}`;
  const alta = await fetch(`${api.url}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: api.service,
      authorization: `Bearer ${api.service}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email: correo, password: clave, email_confirm: true }),
  });
  const usuario = await alta.json();
  if (!alta.ok) throw new Error(`no se pudo crear el usuario de prueba: ${alta.status}`);
  const sesion = await fetch(`${api.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: api.anon, "content-type": "application/json" },
    body: JSON.stringify({ email: correo, password: clave }),
  });
  const datos = await sesion.json();
  if (!sesion.ok) throw new Error(`no se pudo abrir la sesion de prueba: ${sesion.status}`);
  return { userId: usuario.id, correo, token: datos.access_token };
}

/** Llamada a PostgREST con el JWT dado (o con la clave anonima si `token` es null). */
export async function rest(
  api: ApiLocal,
  metodo: string,
  ruta: string,
  token: string | null,
  cuerpo?: unknown,
  extra: Record<string, string> = {},
): Promise<{ status: number; cuerpo: unknown }> {
  const r = await fetch(`${api.url}/rest/v1${ruta}`, {
    method: metodo,
    headers: {
      apikey: api.anon,
      authorization: `Bearer ${token ?? api.anon}`,
      "content-type": "application/json",
      ...extra,
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos: unknown = null;
  try {
    datos = texto === "" ? null : JSON.parse(texto);
  } catch {
    datos = texto;
  }
  return { status: r.status, cuerpo: datos };
}
