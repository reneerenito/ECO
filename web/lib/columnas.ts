// Columnas que el panel puede pedir a cada tabla. TODAS las lecturas del panel usan estas listas:
// nunca "select *".
//
// Por qué:
//  * obras: la RLS deja leer canario y canario_insertado_en, pero no deben mostrarse
//    (docs/auditoria/contexto-para-p3.md §6).
//  * consultas: P2 decidió no exponer la pregunta del comprador (puede tener datos personales),
//    ni datos del comprador o de su llave.
//  * auditoria_resultados: el permiso es por columna; un "select *" da 403
//    (docs/auditoria/contexto-para-p3.md §5).

export const COLUMNAS_TITULAR = "id, nombre, email" as const;

export const COLUMNAS_PERFIL =
  "id, nombre, email, bio, rss_url, regla_por_defecto, precio_por_defecto, verificado" as const;

export const COLUMNAS_OBRAS =
  "id, titulo, tipo, origen, url_origen, regla, precio_por_consulta, idioma, tema, estado, error, num_fragmentos, hash_sha256, sellado_en, publicado_en, creado_en" as const;

export const COLUMNAS_CONSULTAS =
  "id, solicitud_id, obra_id, resultado, costo, pagada, creado_en, obras(titulo)" as const;

/** Lo mínimo para sumar ingresos por mes (sin pregunta ni datos del comprador). */
export const COLUMNAS_CONSULTAS_INGRESOS = "resultado, pagada, costo, creado_en" as const;

export const COLUMNAS_PAGOS =
  "id, periodo_inicio, periodo_fin, num_consultas, total_cobrado, comision_pct, comision, monto_creador, estado, referencia_externa, creado_en" as const;

export const COLUMNAS_AUDITORIA_RESULTADOS =
  "id, corrida_id, obra_id, modelo_id, prueba, n_sondeos, k_detecciones, p_crudo, p_ajustado, nivel, version_metodologia, evaluado_en" as const;

export const COLUMNAS_AUDITORIA_PREFERENCIAS =
  "creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra" as const;

/** Columnas que el panel nunca debe pedir, en ninguna tabla. Se verifica en columnas.test.ts. */
export const COLUMNAS_PROHIBIDAS = [
  "canario",
  "canario_insertado_en",
  "pregunta",
  "comprador_id",
  "api_key_id",
  "fragmento_id",
  "user_id",
  "storage_path",
  "guid_rss",
] as const;

/** Separa una lista "a, b, rel(c)" en nombres de columna, incluidas las de relaciones. */
export function nombresDeColumnas(lista: string): string[] {
  return lista
    .split(/[,()]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
