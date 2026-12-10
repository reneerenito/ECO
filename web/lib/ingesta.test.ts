import { describe, expect, it } from "vitest";
import { prepararIngesta, TAMANO_MAXIMO, type EntradaIngesta } from "./ingesta";

const base: EntradaIngesta = {
  modo: "texto", titulo: "Mi artículo", regla: "de_pago", precio: "0.02", tema: "", idioma: "es",
  contenido: "Texto de la obra", url: "", archivo: null,
};

describe("prepararIngesta", () => {
  it("texto → JSON con contenido y precio, sin creador_id", () => {
    const r = prepararIngesta(base);
    expect(r).toEqual({
      ok: true,
      peticion: { tipo: "json", cuerpo: { titulo: "Mi artículo", regla: "de_pago", idioma: "es", precio_por_consulta: "0.02", contenido: "Texto de la obra" } },
    });
    expect(JSON.stringify(r)).not.toContain("creador_id");
  });

  it("libre no manda precio", () => {
    const r = prepararIngesta({ ...base, regla: "libre", precio: "9" });
    expect(r.ok && r.peticion.tipo === "json" && "precio_por_consulta" in r.peticion.cuerpo).toBe(false);
  });

  it("url → JSON con url; rechaza esquemas que no sean http(s)", () => {
    expect(prepararIngesta({ ...base, modo: "url", url: "https://blog.example/a" })).toMatchObject({
      ok: true, peticion: { tipo: "json", cuerpo: { url: "https://blog.example/a" } },
    });
    expect(prepararIngesta({ ...base, modo: "url", url: "file:///etc/passwd" })).toMatchObject({ ok: false });
  });

  it("archivo → multipart; el título es opcional y se valida el tamaño", () => {
    expect(prepararIngesta({ ...base, modo: "archivo", titulo: "", archivo: { name: "a.pdf", size: 10 } })).toMatchObject({
      ok: true, peticion: { tipo: "multipart" },
    });
    const grande = prepararIngesta({ ...base, modo: "archivo", archivo: { name: "a.pdf", size: TAMANO_MAXIMO + 1 } });
    expect(grande.ok === false && grande.errores.archivo).toMatch(/20 MB/);
    const sin = prepararIngesta({ ...base, modo: "archivo", archivo: null });
    expect(sin.ok === false && sin.errores.archivo).toBeTruthy();
  });

  it("de pago con precio 0 y texto vacío dan errores", () => {
    const r = prepararIngesta({ ...base, precio: "0", contenido: " " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errores).sort()).toEqual(["contenido", "precio"]);
  });
});
