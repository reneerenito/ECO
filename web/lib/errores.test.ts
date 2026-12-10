import { describe, expect, it } from "vitest";
import { MENSAJE_GENERICO, mensajeErrorAuth, mensajeErrorUrl } from "./errores";

describe("mensajeErrorAuth", () => {
  it("traduce los códigos conocidos de Supabase Auth", () => {
    expect(mensajeErrorAuth({ code: "invalid_credentials" })).toBe("Correo o contraseña incorrectos.");
    expect(mensajeErrorAuth({ code: "email_not_confirmed" })).toMatch(/confirma tu correo/);
    expect(mensajeErrorAuth({ code: "weak_password" })).toMatch(/débil/);
  });

  it("trata cualquier 429 como límite de intentos", () => {
    expect(mensajeErrorAuth({ status: 429 })).toMatch(/Demasiados intentos/);
  });

  it("nunca muestra el mensaje crudo del servidor", () => {
    expect(mensajeErrorAuth({ code: "desconocido", message: "detalle interno de la BD" })).toBe(MENSAJE_GENERICO);
    expect(mensajeErrorAuth(null)).toBe(MENSAJE_GENERICO);
  });
});

describe("mensajeErrorUrl", () => {
  it("devuelve null sin código y un mensaje fijo para cualquier otro valor", () => {
    expect(mensajeErrorUrl(null)).toBeNull();
    expect(mensajeErrorUrl("enlace_invalido")).toMatch(/enlace/);
    expect(mensajeErrorUrl("<script>")).toMatch(/enlace/);
  });
});
