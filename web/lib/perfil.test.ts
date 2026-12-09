import { describe, expect, it } from "vitest";
import { urlFeedValida, validarPerfil } from "./perfil";

const base = {
  nombre: "Ana Morales",
  bio: "",
  rss_url: "https://finanzasconana-eco.blogspot.com/feeds/posts/default?alt=rss",
  regla_por_defecto: "de_pago",
  precio_por_defecto: "0.02",
};

describe("validarPerfil", () => {
  it("acepta un perfil válido y convierte vacíos en null", () => {
    const r = validarPerfil({ ...base, bio: "  ", rss_url: "" });
    expect(r).toEqual({
      ok: true,
      valor: { nombre: "Ana Morales", bio: null, rss_url: null, regla_por_defecto: "de_pago", precio_por_defecto: 0.02 },
    });
  });

  it("de pago por defecto exige precio por defecto > 0 (si no, /obras rechazaría el RSS)", () => {
    const r = validarPerfil({ ...base, precio_por_defecto: "0" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.precio_por_defecto).toMatch(/mayor que 0/);
  });

  it("con regla libre conserva el precio por defecto (puede ser 0)", () => {
    const r = validarPerfil({ ...base, regla_por_defecto: "libre", precio_por_defecto: "0" });
    expect(r.ok && r.valor.precio_por_defecto).toBe(0);
  });

  it("reporta nombre vacío, feed inválido y regla inválida", () => {
    const r = validarPerfil({ ...base, nombre: " ", rss_url: "ftp://x", regla_por_defecto: "otra" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errores).sort()).toEqual(["nombre", "regla_por_defecto", "rss_url"]);
  });
});

describe("urlFeedValida", () => {
  it.each([
    ["https://blog.example/feed", true],
    ["http://blog.example/rss.xml", true],
    ["javascript:alert(1)", false],
    ["file:///etc/passwd", false],
    ["blog.example/feed", false],
  ])("%s → %s", (url, esperado) => expect(urlFeedValida(url)).toBe(esperado));
});
