// Ayudas para pruebas de base de datos. Requieren BD_PRUEBAS_URL (base local de Supabase).
// Sin esa variable, las pruebas se saltan. Todos los datos se crean con ids aleatorios y se borran
// al terminar; nunca se usan ids ni datos del seed.
import postgres from "postgres";

export const URL_BD = Deno.env.get("BD_PRUEBAS_URL") ?? "";
export const SIN_BD = URL_BD === "";

export type Sql = ReturnType<typeof postgres>;

export function conectar(): Sql {
  return postgres(URL_BD, { max: 2, onnotice: () => {} });
}

export function hexAleatorio(bytes = 32): string {
  const datos = crypto.getRandomValues(new Uint8Array(bytes));
  let texto = "";
  for (let i = 0; i < datos.length; i++) {
    texto += datos[i].toString(16).padStart(2, "0");
  }
  return texto;
}

export async function sha256Hex(texto: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/** Periodo AAAA-MM con un año fuera de uso real (1000-1999), para no chocar con corridas reales. */
export function periodoDePrueba(): string {
  const azar = crypto.getRandomValues(new Uint32Array(2));
  const anio = 1000 + (azar[0] % 1000);
  const mes = 1 + (azar[1] % 12);
  return `${anio}-${String(mes).padStart(2, "0")}`;
}

export interface Escenario {
  creadorId: string;
  obraId: string;
  modeloId: string;
  corridaId: string;
}

export interface OpcionesEscenario {
  modo?: "simulado" | "real";
  regla?: "libre" | "de_pago" | "prohibido";
  presupuesto?: number;
  pctPorTitular?: number;
  alfa?: number;
  limitePorMinuto?: number;
}

/** Crea titular, obra lista, modelo de prueba y una corrida programada sin preregistro. */
export async function crearEscenario(sql: Sql, opciones: OpcionesEscenario = {}): Promise<Escenario> {
  const regla = opciones.regla ?? "libre";
  const precio = regla === "de_pago" ? 0.02 : 0;
  const [creador] = await sql`
    insert into creadores (nombre) values (${"titular prueba " + hexAleatorio(4)}) returning id`;
  const [obra] = await sql`
    insert into obras (creador_id, titulo, hash_sha256, regla, precio_por_consulta, estado, num_fragmentos)
    values (${creador.id}, ${"obra prueba " + hexAleatorio(4)}, ${hexAleatorio()}, ${regla}, ${precio},
            'lista', 1)
    returning id`;
  const [modelo] = await sql`
    insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida,
                                   limite_por_minuto)
    values (${"prueba-" + crypto.randomUUID()}, 'prueba', 'modelo-prueba', true, 1, 2,
            ${opciones.limitePorMinuto ?? 1000})
    returning id`;
  const corridaId = await crearCorrida(sql, opciones);
  return { creadorId: creador.id, obraId: obra.id, modeloId: modelo.id, corridaId };
}

export async function crearCorrida(sql: Sql, opciones: OpcionesEscenario = {}): Promise<string> {
  for (let intento = 0; intento < 5; intento++) {
    try {
      const [corrida] = await sql`
        insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                        presupuesto_max_usd, pct_max_por_titular)
        values (${periodoDePrueba()}, ${opciones.modo ?? "simulado"}, ${opciones.alfa ?? 0.01}, 42,
                ${hexAleatorio()}, '1.0.0', ${opciones.presupuesto ?? 2}, ${opciones.pctPorTitular ?? 100})
        returning id`;
      return corrida.id;
    } catch (e) {
      if ((e as { code?: string }).code !== "23505") throw e; // periodo repetido: otro intento
    }
  }
  throw new Error("no se pudo crear una corrida de prueba");
}

export interface DatosSondeo {
  tipo?: string;
  clave?: string;
  cota?: number;
  conObra?: boolean;
  resultadoId?: string | null;
}

export async function crearResultado(sql: Sql, e: Escenario, corridaId = e.corridaId): Promise<string> {
  const [corrida] = await sql`select modo from auditoria_corridas where id = ${corridaId}`;
  const [fila] = await sql`
    insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba, version_metodologia)
    values (${corridaId}, ${corrida.modo}, ${e.creadorId}, ${e.obraId}, ${e.modeloId}, 'exacta', '1.0.0')
    returning id`;
  return fila.id;
}

export async function crearSondeo(
  sql: Sql,
  e: Escenario,
  datos: DatosSondeo = {},
  corridaId = e.corridaId,
): Promise<{ id: string; clave: string; hashPrompt: string }> {
  const tipo = datos.tipo ?? "recuerdo";
  const clave = datos.clave ?? `${corridaId}|${e.modeloId}|${tipo}|${crypto.randomUUID()}`;
  const hashPrompt = hexAleatorio();
  const conObra = datos.conObra ?? (tipo === "prefijo" || tipo === "recuerdo" || tipo === "continuacion");
  const [corrida] = await sql`select modo from auditoria_corridas where id = ${corridaId}`;
  const [fila] = await sql`
    insert into auditoria_sondeos (corrida_id, modo, clave_idempotencia, modelo_id, tipo, creador_id, obra_id,
                                   resultado_id, idioma, hash_prompt, cota_usd)
    values (${corridaId}, ${corrida.modo}, ${clave}, ${e.modeloId}, ${tipo},
            ${conObra ? e.creadorId : null}, ${conObra ? e.obraId : null}, ${datos.resultadoId ?? null},
            'es', ${hashPrompt}, ${datos.cota ?? 0.01})
    returning id`;
  return { id: fila.id, clave, hashPrompt };
}

/** Borra todo lo creado por crearEscenario (las corridas y sondeos caen en cascada). */
export async function borrarEscenario(sql: Sql, e: Escenario, corridasExtra: string[] = []): Promise<void> {
  await sql`delete from auditorias where obra_id = ${e.obraId}`;
  const corridas = [e.corridaId];
  for (let i = 0; i < corridasExtra.length; i++) corridas.push(corridasExtra[i]);
  await sql`delete from auditoria_corridas where id = any(${corridas})`;
  await sql`delete from auditoria_modelos where id = ${e.modeloId}`;
  await sql`delete from creadores where id = ${e.creadorId}`;
}

/** Ejecuta fn y devuelve el código SQLSTATE del error que lanzó, o null si no falló. */
export async function codigoDeError(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "sin_codigo";
  }
}

/** LlamarRpc sobre postgres: select * from public.<funcion>(arg => $1, ...). Solo para pruebas. */
export function rpcPostgres(sql: Sql) {
  return async (funcion: string, argumentos: Record<string, unknown>): Promise<Record<string, unknown>[]> => {
    if (!/^auditoria_[a-z_]+$/.test(funcion)) throw new Error(`funcion no permitida: ${funcion}`);
    const nombres = Object.keys(argumentos);
    const partes: string[] = [];
    const valores: unknown[] = [];
    for (let i = 0; i < nombres.length; i++) {
      if (!/^p_[a-z_]+$/.test(nombres[i])) throw new Error(`argumento no permitido: ${nombres[i]}`);
      partes.push(`${nombres[i]} => $${i + 1}`);
      const valor = argumentos[nombres[i]];
      valores.push(valor === undefined ? null : valor);
    }
    // deno-lint-ignore no-explicit-any
    const filas = await sql.unsafe(`select * from public.${funcion}(${partes.join(", ")})`, valores as any[]);
    const salida: Record<string, unknown>[] = [];
    for (const fila of filas) salida.push({ ...fila });
    return salida;
  };
}

/** Embedding determinista de 384 dimensiones a partir del SHA-256 del texto (normalizado). */
export async function embeddingDePrueba(texto: string): Promise<number[]> {
  const semilla = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
  const vector: number[] = [];
  let suma = 0;
  for (let i = 0; i < 384; i++) {
    const v = (semilla[i % 32] ^ (i * 31 & 255)) / 255 - 0.5;
    vector.push(v);
    suma += v * v;
  }
  const norma = Math.sqrt(suma);
  for (let i = 0; i < vector.length; i++) vector[i] = vector[i] / norma;
  return vector;
}

export interface ObraConFragmentos {
  obraId: string;
  fragmentos: { id: number; orden: number; contenido: string }[];
}

/** Crea una obra de texto con n fragmentos (sin embedding) para el titular dado. */
export async function crearObraConFragmentos(
  sql: Sql,
  creadorId: string,
  n: number,
  opciones: { tipo?: string; estado?: string; regla?: string } = {},
): Promise<ObraConFragmentos> {
  const regla = opciones.regla ?? "libre";
  const [obra] = await sql`
    insert into obras (creador_id, titulo, tipo, hash_sha256, regla, precio_por_consulta, estado, num_fragmentos)
    values (${creadorId}, ${"obra con fragmentos " + hexAleatorio(4)}, ${
    opciones.tipo ?? "texto"
  }, ${hexAleatorio()},
            ${regla}, ${regla === "de_pago" ? 0.02 : 0}, ${opciones.estado ?? "lista"}, ${n})
    returning id`;
  const fragmentos: { id: number; orden: number; contenido: string }[] = [];
  for (let i = 1; i <= n; i++) {
    const contenido = `Parrafo ${i} de prueba ${hexAleatorio(6)}. Texto con acentos: canción, año, pingüino.`;
    const [f] = await sql`
      insert into fragmentos (obra_id, orden, contenido) values (${obra.id}, ${i}, ${contenido}) returning id`;
    fragmentos.push({ id: Number(f.id), orden: i, contenido });
  }
  return { obraId: obra.id, fragmentos };
}
