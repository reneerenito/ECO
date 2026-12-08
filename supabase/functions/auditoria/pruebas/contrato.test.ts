// T30 · Contrato de /informe contra docs/openapi.yaml (R8.8, R21.10). Sin base de datos.
// Las respuestas reales se validan dentro de pruebas_bd/informe.bd.test.ts con el mismo validador; aqui se prueba
// el validador y que el ejemplo y el error del contrato (docs/auditoria/informe-contrato.md) cumplen el esquema.
import { assert, assertEquals } from "@std/assert";
import { cargarOpenapi, esquemaDe, esquemaRespuestaInforme, validar } from "./ayudas/esquema_openapi.ts";

const CONTRATO = new URL("../../../../docs/auditoria/informe-contrato.md", import.meta.url);
const documento = await cargarOpenapi();

async function bloquesJson(): Promise<unknown[]> {
  const texto = await Deno.readTextFile(CONTRATO);
  const salida: unknown[] = [];
  const partes = texto.split("```json");
  for (let i = 1; i < partes.length; i++) salida.push(JSON.parse(partes[i].split("```")[0]));
  return salida;
}

Deno.test("openapi declara el informe y las respuestas de error de /informe/v1/{creador}", () => {
  for (const status of [200, 400, 401, 403, 404, 405]) esquemaRespuestaInforme(documento, status);
  const informe = esquemaDe(documento, "InformeAuditoria");
  assert(Array.isArray(informe.required));
});

Deno.test("el ejemplo del contrato cumple InformeAuditoria y el error cumple Error, en modo estricto", async () => {
  const [ejemplo, errorEjemplo] = await bloquesJson();
  assertEquals(validar(documento, esquemaRespuestaInforme(documento, 200), ejemplo, { estricto: true }), []);
  assertEquals(
    validar(documento, esquemaRespuestaInforme(documento, 401), errorEjemplo, { estricto: true }),
    [],
  );
});

Deno.test("el validador detecta tipo, enum, nullable, requeridos, formato y propiedades no declaradas", async () => {
  const [ejemplo] = await bloquesJson();
  const base = ejemplo as Record<string, unknown>;
  const informe = esquemaRespuestaInforme(documento, 200);
  const casos: [string, Record<string, unknown>, string][] = [
    ["tipo", { ...base, obras_auditadas: "3" }, "$.obras_auditadas: se esperaba integer"],
    ["enum", { ...base, modo: "otro" }, "$.modo:"],
    ["nullable", { ...base, resumen: null }, "$.resumen: null no permitido"],
    ["formato", { ...base, creador_id: "no-uuid" }, "$.creador_id: no es uuid"],
    ["fecha", { ...base, generado_en: "ayer" }, "$.generado_en: no es date-time"],
    ["extra", { ...base, secreto: "x" }, "$: la propiedad secreto no esta en el esquema"],
    [
      "anidado",
      { ...base, pagina: { limite: 1.5, total_resultados: 0, siguiente_cursor: null } },
      "$.pagina.limite",
    ],
    [
      "item",
      { ...base, resultados: [{ ...(base.resultados as Record<string, unknown>[])[0], nivel: "raro" }] },
      "$.resultados[0].nivel",
    ],
  ];
  for (let i = 0; i < casos.length; i++) {
    const fallos = validar(documento, informe, casos[i][1], { estricto: true });
    assert(
      fallos.length > 0 && fallos[0].startsWith(casos[i][2]),
      `${casos[i][0]}: ${JSON.stringify(fallos)}`,
    );
  }
  const sinResumen: Record<string, unknown> = { ...base };
  delete sinResumen.resumen;
  assertEquals(validar(documento, informe, sinResumen), ["$: falta resumen"]);
  // sin modo estricto una propiedad extra no falla
  assertEquals(validar(documento, informe, { ...base, extra: 1 }), []);
});
