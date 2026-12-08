import { assert, assertEquals } from "@std/assert";
import { llavesFaltantes, validarConfig, VARIABLES_OBLIGATORIAS } from "../config.ts";

function entornoValido(): Record<string, string> {
  return {
    ECO_ENTORNO: "pruebas",
    INGESTA_SECRET: "secreto-falso-largo",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "llave-falsa",
    SUPABASE_DB_URL: "postgresql://postgres:falsa@localhost:54322/postgres",
    AUDITORIA_ALFA: "0.01",
    AUDITORIA_PRESUPUESTO_MAX_USD: "2.00",
    AUDITORIA_CONSENTIMIENTO_POR_DEFECTO: "opt_in",
    ECO_IDIOMA_POR_DEFECTO: "es",
    AUDITORIA_SECRETO_BAJA: "otro-secreto-falso",
    ECO_URL_PANEL: "http://localhost:3000",
  };
}

Deno.test("entorno valido: aplica los defectos del diseno", () => {
  const r = validarConfig(entornoValido());
  assertEquals(r.faltantes, []);
  assertEquals(r.invalidas, []);
  const c = r.config!;
  assertEquals(c.alfa, 0.01);
  assertEquals(c.presupuestoMaxUsd, 2);
  assertEquals(c.entorno, "pruebas");
  assertEquals(c.prefijoReglas, ["libre"]);
  assertEquals(c.maxRespuestaCaracteres, 2000);
  assertEquals(c.minControles, 5);
  assertEquals(c.loteMaxSondeos, 20);
  assertEquals(c.reintentosMax, 3);
  assertEquals(c.permitirSimulado, false);
  assertEquals(c.informeLimiteMaximo, 200);
});

Deno.test("sin ECO_ENTORNO no hay defecto: se lista como faltante", () => {
  const env = entornoValido();
  delete env.ECO_ENTORNO;
  const r = validarConfig(env);
  assertEquals(r.config, null);
  assertEquals(r.faltantes, ["ECO_ENTORNO"]);
  env.ECO_ENTORNO = " ";
  assertEquals(validarConfig(env).faltantes, ["ECO_ENTORNO"]);
});

Deno.test("cada variable obligatoria ausente se lista por nombre", () => {
  for (let i = 0; i < VARIABLES_OBLIGATORIAS.length; i++) {
    const nombre = VARIABLES_OBLIGATORIAS[i];
    const env = entornoValido();
    delete env[nombre];
    const r = validarConfig(env);
    assertEquals(r.config, null, nombre);
    assertEquals(r.faltantes, [nombre]);
  }
});

Deno.test("una variable vacia cuenta como faltante", () => {
  const env = entornoValido();
  env.AUDITORIA_ALFA = "  ";
  assertEquals(validarConfig(env).faltantes, ["AUDITORIA_ALFA"]);
});

Deno.test("valores fuera de rango se listan como invalidos", () => {
  const casos: [string, string][] = [
    ["AUDITORIA_ALFA", "0.5"],
    ["AUDITORIA_ALFA", "0"],
    ["AUDITORIA_ALFA", "abc"],
    ["AUDITORIA_PRESUPUESTO_MAX_USD", "-1"],
    ["AUDITORIA_CONSENTIMIENTO_POR_DEFECTO", "quizas"],
    ["ECO_ENTORNO", "otro"],
    ["ECO_IDIOMA_POR_DEFECTO", "espanol"],
    ["ECO_URL_PANEL", "no-es-url"],
    ["AUDITORIA_MIN_CONTROLES", "2.5"],
    ["AUDITORIA_LOTE_MAX_SONDEOS", "0"],
    ["AUDITORIA_PREFIJO_REGLAS", "libre,prohibido"],
    ["ECO_PERMITIR_SIMULADO", "si"],
    ["AUDITORIA_PCT_MAX_POR_TITULAR", "150"],
  ];
  for (let i = 0; i < casos.length; i++) {
    const env = entornoValido();
    env[casos[i][0]] = casos[i][1];
    const r = validarConfig(env);
    assertEquals(r.config, null, casos[i].join("="));
    assertEquals(r.invalidas, [casos[i][0]]);
    assertEquals(r.faltantes, []);
  }
});

Deno.test("relaciones entre variables: limites del informe y reserva mayor que el lote", () => {
  const a = entornoValido();
  a.INFORME_LIMITE_POR_DEFECTO = "300";
  assertEquals(validarConfig(a).invalidas, ["INFORME_LIMITE_POR_DEFECTO"]);
  const b = entornoValido();
  b.AUDITORIA_RESERVA_SEGUNDOS = "30";
  assertEquals(validarConfig(b).invalidas, ["AUDITORIA_RESERVA_SEGUNDOS"]);
});

Deno.test("lista de reglas de prefijo con varias reglas", () => {
  const env = entornoValido();
  env.AUDITORIA_PREFIJO_REGLAS = "libre, de_pago,libre";
  assertEquals(validarConfig(env).config!.prefijoReglas, ["libre", "de_pago"]);
});

Deno.test("el resultado de error nunca contiene valores", () => {
  const env = entornoValido();
  env.AUDITORIA_ALFA = "VALOR-SECRETO-INVALIDO";
  delete env.INGESTA_SECRET;
  const texto = JSON.stringify(validarConfig(env));
  assert(!texto.includes("VALOR-SECRETO-INVALIDO"));
  assert(!texto.includes("llave-falsa"));
  assert(texto.includes("AUDITORIA_ALFA") && texto.includes("INGESTA_SECRET"));
});

Deno.test("llavesFaltantes lista nombres de modelos activos sin llave", () => {
  const env = { AUDITORIA_LLAVE_A: "x" };
  const r = llavesFaltantes(
    [
      { variable_llave: "AUDITORIA_LLAVE_A" },
      { variable_llave: "AUDITORIA_LLAVE_B" },
      { variable_llave: "AUDITORIA_LLAVE_B" },
      { variable_llave: "minuscula" },
      { variable_llave: null },
    ],
    env,
  );
  assertEquals(r.faltantes, ["AUDITORIA_LLAVE_B"]);
  assertEquals(r.invalidas.length, 2);
});

Deno.test("SUPABASE_DB_URL es obligatoria, debe ser una URL de postgres y no aparece en los errores", () => {
  const env = entornoValido();
  env.SUPABASE_DB_URL = "mysql://x";
  const r = validarConfig(env);
  assertEquals(r.config, null);
  assertEquals(r.invalidas, ["SUPABASE_DB_URL"]);
  assert(!JSON.stringify(r).includes("mysql"));
  delete env.SUPABASE_DB_URL;
  assertEquals(validarConfig(env).faltantes, ["SUPABASE_DB_URL"]);
});
