// Datos sinteticos de desarrollo (T12; R14, R16.3). Genera N titulares con M obras cada uno a partir de una
// semilla. La FORMA (nombres, titulos, reglas, idiomas, parrafos) depende solo de la semilla; los ids son
// siempre aleatorios (UUID) y los usuarios de Auth son locales, nunca ids fijos.
//
// Uso:
//   SUPABASE_DB_URL=postgresql://... deno run --allow-env --allow-net --allow-read \
//     herramientas/datos_sinteticos.ts --titulares 3 --obras 4 --semilla 7 [--usuarios id1,id2,id3]
// `--usuarios` enlaza a cada titular con un usuario de Auth que ya existe (en vez de crear uno sin contrasena).
import postgres from "postgres";
import { mulberry32 } from "../estadistica.ts";
import type { ReglaObra } from "../seleccion.ts";

export interface PlanObra {
  titulo: string;
  regla: ReglaObra;
  idioma: "es" | "en";
  parrafos: string[];
}

export interface PlanTitular {
  nombre: string;
  obras: PlanObra[];
}

const TEMAS_ES = ["ahorro", "inversion", "presupuesto", "deudas", "impuestos", "jubilacion", "seguros"];
const TEMAS_EN = ["saving", "investing", "budgeting", "debt", "taxes", "retirement", "insurance"];
const FRASES_ES = [
  "Conviene revisar los gastos fijos cada mes antes de tomar una decision.",
  "Un colchon de liquidez evita vender activos en el peor momento.",
  "Las comisiones pequenas, sostenidas durante anios, cambian el resultado final.",
  "Separa el dinero de los imprevistos del dinero de los gastos diarios.",
  "Diversificar no elimina el riesgo, pero reparte las sorpresas.",
  "Automatizar el ahorro quita la tentacion de gastarlo antes.",
];
const FRASES_EN = [
  "Review your fixed expenses every month before making a decision.",
  "A liquidity cushion avoids selling assets at the worst moment.",
  "Small fees, sustained for years, change the final result.",
  "Keep emergency money apart from everyday spending money.",
  "Diversifying does not remove risk, but it spreads the surprises.",
  "Automating savings removes the temptation to spend first.",
];

function elegir<T>(lista: T[], g: { siguiente(): number }): T {
  return lista[Math.floor(g.siguiente() * lista.length)];
}

/** Plan determinista: la misma semilla da exactamente el mismo plan. Funcion pura. */
export function generarPlan(titulares: number, obrasPorTitular: number, semilla: number): PlanTitular[] {
  if (
    !Number.isInteger(titulares) || titulares < 0 || !Number.isInteger(obrasPorTitular) || obrasPorTitular < 0
  ) {
    throw new RangeError("titulares y obras deben ser enteros >= 0");
  }
  const g = mulberry32(semilla);
  const plan: PlanTitular[] = [];
  for (let t = 0; t < titulares; t++) {
    const obras: PlanObra[] = [];
    for (let o = 0; o < obrasPorTitular; o++) {
      const sorteoRegla = g.siguiente();
      const regla: ReglaObra = sorteoRegla < 0.4 ? "libre" : sorteoRegla < 0.9 ? "de_pago" : "prohibido";
      const idioma: "es" | "en" = g.siguiente() < 0.8 ? "es" : "en";
      const tema = elegir(idioma === "es" ? TEMAS_ES : TEMAS_EN, g);
      const nParrafos = 2 + Math.floor(g.siguiente() * 4);
      const parrafos: string[] = [];
      for (let p = 0; p < nParrafos; p++) {
        const frases: string[] = [];
        const nFrases = 2 + Math.floor(g.siguiente() * 3);
        for (let f = 0; f < nFrases; f++) frases.push(elegir(idioma === "es" ? FRASES_ES : FRASES_EN, g));
        parrafos.push(frases.join(" "));
      }
      obras.push({ titulo: `Notas de ${tema} ${t + 1}.${o + 1}`, regla, idioma, parrafos });
    }
    plan.push({ nombre: `Titular sintetico ${t + 1}`, obras });
  }
  return plan;
}

export interface InsertadoTitular {
  creadorId: string;
  userId: string;
  obras: { id: string; titulo: string; regla: ReglaObra }[];
}

async function sha256(texto: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
  let hex = "";
  for (let i = 0; i < d.length; i++) hex += d[i].toString(16).padStart(2, "0");
  return hex;
}

/** Inserta el plan con ids aleatorios y usuarios de Auth locales. Los fragmentos quedan sin embedding. */
export async function insertarPlan(
  sql: postgres.Sql,
  plan: PlanTitular[],
  opciones: { consentimiento?: boolean; usuarios?: string[] } = {},
): Promise<InsertadoTitular[]> {
  const salida: InsertadoTitular[] = [];
  for (let t = 0; t < plan.length; t++) {
    // `usuarios`: ids de usuarios de Auth ya creados (por ejemplo con contrasena, para probar el JWT del titular)
    let userId = opciones.usuarios?.[t] ?? "";
    if (userId === "") {
      userId = crypto.randomUUID();
      await sql`
        insert into auth.users (id, email, aud, role)
        values (${userId}, ${userId + "@sintetico.invalid"}, 'authenticated', 'authenticated')`;
    }
    // un disparador de P1 puede haber enlazado ya un titular al usuario; si no, se crea
    const [c] = await sql`
      insert into creadores (nombre, user_id) values (${plan[t].nombre}, ${userId})
      on conflict (user_id) do update set nombre = excluded.nombre
      returning id`;
    if (opciones.consentimiento ?? true) {
      await sql`
        insert into auditoria_preferencias (creador_id, auditoria_activa) values (${c.id}, true)
        on conflict (creador_id) do update set auditoria_activa = true`;
    }
    const obras: InsertadoTitular["obras"] = [];
    for (let o = 0; o < plan[t].obras.length; o++) {
      const p = plan[t].obras[o];
      const hash = await sha256(p.parrafos.join("\n\n") + "|" + crypto.randomUUID());
      const [obra] = await sql`
        insert into obras (creador_id, titulo, tipo, hash_sha256, regla, precio_por_consulta, idioma, estado,
                           num_fragmentos)
        values (${c.id}, ${p.titulo}, 'texto', ${hash}, ${p.regla}, ${p.regla === "de_pago" ? 0.02 : 0},
                ${p.idioma}, 'lista', ${p.parrafos.length})
        returning id`;
      for (let k = 0; k < p.parrafos.length; k++) {
        await sql`insert into fragmentos (obra_id, orden, contenido) values (${obra.id}, ${k + 1}, ${
          p.parrafos[k]
        })`;
      }
      obras.push({ id: obra.id, titulo: p.titulo, regla: p.regla });
    }
    salida.push({ creadorId: c.id, userId, obras });
  }
  return salida;
}

/** Borra lo insertado (los titulares se llevan sus obras, fragmentos y datos de auditoria en cascada). */
export async function borrarInsertados(sql: postgres.Sql, datos: InsertadoTitular[]): Promise<void> {
  for (let i = 0; i < datos.length; i++) {
    await sql`delete from creadores where id = ${datos[i].creadorId}`;
    await sql`delete from auth.users where id = ${datos[i].userId}`;
  }
}

function argumento(args: string[], nombre: string, defecto: number): number {
  const i = args.indexOf(`--${nombre}`);
  if (i < 0) return defecto;
  const n = Number(args[i + 1]);
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`--${nombre} debe ser un entero >= 0`);
  return n;
}

if (import.meta.main) {
  const url = Deno.env.get("SUPABASE_DB_URL");
  if (!url) {
    console.error("Falta SUPABASE_DB_URL.");
    Deno.exit(1);
  }
  if (Deno.env.get("ECO_ENTORNO") === "produccion") {
    console.error("datos_sinteticos.ts no corre en produccion.");
    Deno.exit(1);
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const plan = generarPlan(
      argumento(Deno.args, "titulares", 2),
      argumento(Deno.args, "obras", 3),
      argumento(Deno.args, "semilla", 1),
    );
    const i = Deno.args.indexOf("--usuarios");
    const usuarios = i >= 0 ? Deno.args[i + 1].split(",") : undefined;
    const datos = await insertarPlan(sql, plan, { usuarios });
    console.log(JSON.stringify(datos, null, 2));
  } finally {
    await sql.end();
  }
}
