import { describe, expect, it } from "vitest";
import { MENSAJE_BD_GENERICO, mensajeErrorBd, mensajeErrorIngesta } from "./errores-bd";

describe("mensajeErrorBd", () => {
  it("traduce el error del trigger de transiciones (42501)", () => {
    expect(mensajeErrorBd({ code: "42501", message: "Solo puedes retirar..." })).toMatch(/retirar una obra publicada/);
  });
  it("traduce el check de precio (23514)", () => {
    expect(mensajeErrorBd({ code: "23514" })).toMatch(/mayor que 0/);
  });
  it("no filtra mensajes crudos", () => {
    expect(mensajeErrorBd({ code: "XX000", message: "detalle interno" })).toBe(MENSAJE_BD_GENERICO);
    expect(mensajeErrorBd(null)).toBe(MENSAJE_BD_GENERICO);
  });
});

describe("mensajeErrorIngesta", () => {
  it("traduce códigos de /obras", () => {
    expect(mensajeErrorIngesta("obra_duplicada")).toMatch(/ya está registrada/);
    expect(mensajeErrorIngesta("muy_grande")).toMatch(/20 MB/);
  });
  it("usa un mensaje genérico para lo desconocido", () => {
    expect(mensajeErrorIngesta("interno")).toMatch(/No pudimos registrar/);
    expect(mensajeErrorIngesta(undefined)).toMatch(/No pudimos registrar/);
  });
});

import { interpretarFalloIngesta } from "./errores-bd";

describe("interpretarFalloIngesta", () => {
  it("duplicada: enlaza a la obra existente", () => {
    expect(interpretarFalloIngesta(409, { error: { codigo: "obra_duplicada", mensaje: "Esta obra ya está registrada.", obra_id: "abc" } })).toEqual({
      mensaje: "Esta obra ya está registrada en tu cuenta.",
      obraId: "abc",
    });
  });

  it("5xx sin formato de ECO (función cortada por CPU): avisa que pudo quedar registrada", () => {
    const r = interpretarFalloIngesta(500, { error: undefined });
    expect(r.revisarObras).toBe(true);
    expect(r.mensaje).toMatch(/Procesando/);
    expect(interpretarFalloIngesta(546, null).revisarObras).toBe(true);
  });

  it("fallo de fragmentación: registrada con error, enlaza a la obra", () => {
    expect(interpretarFalloIngesta(500, { error: { codigo: "fragmentacion", obra_id: "x" } }).obraId).toBe("x");
  });

  it("errores de validación de /obras usan su mensaje y no enlazan", () => {
    expect(interpretarFalloIngesta(413, { error: { codigo: "muy_grande" } })).toEqual({ mensaje: "El archivo supera 20 MB." });
    expect(interpretarFalloIngesta(400, null).revisarObras).toBeUndefined();
  });

  it("explica url_no_soportada y url_invalida (códigos nuevos de /obras)", () => {
    expect(interpretarFalloIngesta(422, { error: { codigo: "url_no_soportada" } }).mensaje).toMatch(/artículo público o sube el archivo/);
    expect(interpretarFalloIngesta(400, { error: { codigo: "url_invalida" } }).mensaje).toMatch(/http/);
  });

  it("ya no pide evitar volver a subir: /obras reemplaza el registro fallido", () => {
    expect(interpretarFalloIngesta(546, null).mensaje).toMatch(/vuelve a subirla/);
    expect(interpretarFalloIngesta(500, { error: { codigo: "fragmentacion" } }).mensaje).toMatch(/volver a subirla/);
  });
});
