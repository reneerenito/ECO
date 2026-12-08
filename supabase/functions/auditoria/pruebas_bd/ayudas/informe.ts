// Datos sinteticos de informes para pruebas: titulares con usuario de Auth, obras, modelos y una corrida
// terminada preparada directamente en la base (sin llamar a ningun modelo). Todo con ids aleatorios.
import { hexAleatorio, periodoDePrueba, type Sql } from "./bd.ts";

export interface TitularSintetico {
  creadorId: string;
  userId: string;
  obras: string[];
}

export interface InformeSintetico {
  titulares: TitularSintetico[];
  modelos: { id: string; nombre: string }[];
  corridaId: string;
  periodo: string;
  modo: "real" | "simulado";
}

export interface OpcionesInforme {
  modo?: "real" | "simulado";
  nTitulares?: number;
  nObras?: number;
  nModelos?: number;
  periodo?: string;
  /** El primer par (obra, modelo) del primer titular lleva evidencia. Por defecto true. */
  evidencia?: boolean;
  /** Ids de usuarios de Auth ya creados (uno por titular). Si faltan, se crean usuarios sin contraseña. */
  usuarios?: string[];
  /** El titular no consiente la auditoria (sin fila de preferencias con auditoria_activa). */
  sinConsentimiento?: boolean;
}

/** Crea un usuario de Auth. Un disparador de P1 (`alta_creador`) puede enlazarle un titular por su correo. */
export async function crearUsuarioAuth(sql: Sql): Promise<string> {
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id, email, aud, role) values (${id}, ${
    id + "@prueba.invalid"
  }, 'authenticated', 'authenticated')`;
  return id;
}

export async function crearInformeSintetico(sql: Sql, o: OpcionesInforme = {}): Promise<InformeSintetico> {
  const modo = o.modo ?? "real";
  const nTitulares = o.nTitulares ?? 1;
  const nObras = o.nObras ?? 3;
  const nModelos = o.nModelos ?? 2;
  const periodo = o.periodo ?? periodoDePrueba();

  const modelos: { id: string; nombre: string }[] = [];
  for (let i = 0; i < nModelos; i++) {
    const proveedor = `prov-${crypto.randomUUID().slice(0, 8)}`;
    const [m] = await sql`
      insert into auditoria_modelos (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida)
      values (${proveedor}, 'openai_compatible', ${"modelo-" + i}, false, 1, 2) returning id`;
    modelos.push({ id: m.id, nombre: `${proveedor}/modelo-${i}` });
  }
  const [corrida] = await sql`
    insert into auditoria_corridas (periodo, modo, alfa, semilla, hash_configuracion, version_metodologia,
                                    presupuesto_max_usd, pct_max_por_titular)
    values (${periodo}, ${modo}, 0.01, 1, ${hexAleatorio()}, '1.0.0', 2, 100) returning id`;

  const titulares: TitularSintetico[] = [];
  for (let t = 0; t < nTitulares; t++) {
    const userId = o.usuarios?.[t] ?? await crearUsuarioAuth(sql);
    const [c] = await sql`
      insert into creadores (nombre, user_id) values (${"titular informe " + hexAleatorio(4)}, ${userId})
      on conflict (user_id) do update set nombre = excluded.nombre
      returning id`;
    if (!o.sinConsentimiento) {
      await sql`insert into auditoria_preferencias (creador_id, auditoria_activa) values (${c.id}, true)`;
    }
    const obras: string[] = [];
    for (let i = 0; i < nObras; i++) {
      const [ob] = await sql`
        insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
        values (${c.id}, ${`Obra ${t}-${i}`}, ${hexAleatorio()}, 'libre', 'lista', 1) returning id`;
      obras.push(ob.id);
      for (let m = 0; m < nModelos; m++) {
        const evidencia = (o.evidencia ?? true) && t === 0 && i === 0 && m === 0;
        await sql`
          insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba,
                                            version_metodologia, n_sondeos, k_detecciones, log_p_crudo, p_crudo,
                                            log_p_ajustado, p_ajustado, nivel, evaluado_en)
          values (${corrida.id}, ${modo}, ${c.id}, ${ob.id}, ${modelos[m].id}, 'exacta', '1.0.0', 2,
                  ${evidencia ? 2 : 0}, ${evidencia ? -90 : 0}, ${evidencia ? Math.exp(-90) : 1},
                  ${evidencia ? -88 : 0}, ${evidencia ? Math.exp(-88) : 1},
                  ${evidencia ? "evidencia" : "sin_hallazgos"}, now())`;
      }
    }
    titulares.push({ creadorId: c.id, userId, obras });
  }
  // controles de la corrida: por modelo, un positivo detectado y un negativo limpio
  for (let m = 0; m < nModelos; m++) {
    for (const tipo of ["control_positivo", "control_negativo"]) {
      await sql`
        insert into auditoria_sondeos (corrida_id, modo, clave_idempotencia, modelo_id, tipo, idioma, hash_prompt,
                                       cota_usd)
        values (${corrida.id}, ${modo}, ${crypto.randomUUID()}, ${
        modelos[m].id
      }, ${tipo}, 'es', ${hexAleatorio()},
                0.001)`;
    }
  }
  await sql`select auditoria_preregistrar(${corrida.id}::uuid)`;
  await sql`
    update auditoria_sondeos set estado = 'ok', detecto_objetivo = (tipo = 'control_positivo')
     where corrida_id = ${corrida.id}`;
  await sql`update auditoria_corridas set fase = 'terminada', estado = 'completada' where id = ${corrida.id}`;
  if (modo === "real") {
    await sql`update auditoria_resultados set visible_titular = true where corrida_id = ${corrida.id}`;
  }
  return { titulares, modelos, corridaId: corrida.id, periodo, modo };
}

export async function borrarInformeSintetico(sql: Sql, i: InformeSintetico): Promise<void> {
  await sql`delete from auditoria_corridas where id = ${i.corridaId}`;
  for (const t of i.titulares) {
    await sql`delete from creadores where id = ${t.creadorId}`;
    await sql`delete from auth.users where id = ${t.userId}`;
  }
  for (const m of i.modelos) await sql`delete from auditoria_modelos where id = ${m.id}`;
}
