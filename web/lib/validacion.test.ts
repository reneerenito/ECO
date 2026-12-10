import { describe, expect, it } from "vitest";
import { campo, sinErrores, validarIngreso, validarRegistro } from "./validacion";

const valido = { nombre: "Ana Morales", email: "ana@ejemplo.com", contrasena: "secreta123", confirmacion: "secreta123" };

describe("validarRegistro", () => {
  it("acepta datos válidos", () => {
    expect(sinErrores(validarRegistro(valido))).toBe(true);
  });

  it("detecta cada campo inválido", () => {
    const e = validarRegistro({ nombre: "  ", email: "no-es-correo", contrasena: "corta", confirmacion: "otra" });
    expect(e.nombre).toBeDefined();
    expect(e.email).toBeDefined();
    expect(e.contrasena).toMatch(/8 caracteres/);
    expect(e.confirmacion).toMatch(/no coinciden/);
  });

  it("limita la contraseña a 72 caracteres (límite de bcrypt en Supabase Auth)", () => {
    const larga = "a".repeat(73);
    expect(validarRegistro({ ...valido, contrasena: larga, confirmacion: larga }).contrasena).toMatch(/72/);
  });
});

describe("validarIngreso", () => {
  it("pide correo válido y contraseña", () => {
    expect(sinErrores(validarIngreso({ email: "ana@ejemplo.com", contrasena: "x" }))).toBe(true);
    const e = validarIngreso({ email: "", contrasena: "" });
    expect(e.email).toBeDefined();
    expect(e.contrasena).toBeDefined();
  });
});

describe("campo", () => {
  it("devuelve texto o cadena vacía, nunca otro tipo", () => {
    const d = new FormData();
    d.set("email", "ana@ejemplo.com");
    d.set("archivo", new Blob(["x"]));
    expect(campo(d, "email")).toBe("ana@ejemplo.com");
    expect(campo(d, "archivo")).toBe("");
    expect(campo(d, "falta")).toBe("");
  });
});
