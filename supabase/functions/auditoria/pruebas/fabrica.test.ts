import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  type Adaptador,
  constructoresReales,
  crearCliente,
  type Entorno,
  ErrorConfiguracion,
  type FilaModelo,
} from "../clientes/fabrica.ts";
import { ClienteModeloMock } from "../clientes/mock.ts";
import { ClienteOpenAICompatible } from "../clientes/openai_compatible.ts";
import { ClienteAnthropic } from "../clientes/anthropic.ts";
import { ClienteGemini } from "../clientes/gemini.ts";
import type { ClienteModelo } from "../clientes/tipos.ts";

const configMock = { probabilidad: 1, semilla: 1, memoria: {} };
const clienteFalso: ClienteModelo = {
  completar: () =>
    Promise.resolve({
      texto: "",
      idModeloRespuesta: null,
      tokensEntrada: 0,
      tokensSalida: 0,
      latenciaMs: 0,
    }),
};

function fila(adaptador: Adaptador): FilaModelo {
  return { adaptador, proveedor: "p", id_modelo: "m" };
}

function codigoDe(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof ErrorConfiguracion) return e.codigo;
    throw e;
  }
  return "sin_error";
}

const ENTORNOS: Entorno[] = ["desarrollo", "pruebas", "produccion"];

Deno.test("mock en corrida real se rechaza en todos los entornos", () => {
  for (const entorno of ENTORNOS) {
    assertEquals(
      codigoDe(() => crearCliente(fila("mock"), { modo: "real" }, { entorno, configMock })),
      "mock_no_permitido_en_real",
      entorno,
    );
  }
});

Deno.test("mock en real se rechaza aunque haya cliente de prueba inyectado", () => {
  const opciones = { entorno: "pruebas", configMock, clientePrueba: clienteFalso };
  assertEquals(
    codigoDe(() => crearCliente(fila("mock"), { modo: "real" }, opciones)),
    "mock_no_permitido_en_real",
  );
});

Deno.test("mock en corrida simulada se permite y necesita configuracion", () => {
  for (const entorno of ENTORNOS) {
    const cliente = crearCliente(fila("mock"), { modo: "simulado" }, { entorno, configMock });
    assert(cliente instanceof ClienteModeloMock);
  }
  assertEquals(
    codigoDe(() => crearCliente(fila("mock"), { modo: "simulado" }, { entorno: "desarrollo" })),
    "mock_sin_configuracion",
  );
});

Deno.test("cliente de prueba: solo con entorno pruebas, adaptador prueba y cliente inyectado", () => {
  for (const modo of ["simulado", "real"] as const) {
    const aceptado = crearCliente(fila("prueba"), { modo }, {
      entorno: "pruebas",
      clientePrueba: clienteFalso,
    });
    assert(aceptado === clienteFalso);
    for (const entorno of ["desarrollo", "produccion"]) {
      assertEquals(
        codigoDe(() => crearCliente(fila("prueba"), { modo }, { entorno, clientePrueba: clienteFalso })),
        "cliente_prueba_no_permitido",
      );
    }
    assertEquals(
      codigoDe(() => crearCliente(fila("prueba"), { modo }, { entorno: "pruebas" })),
      "cliente_prueba_no_permitido",
    );
  }
});

Deno.test("un cliente inyectado no se usa con una fila que no es prueba", () => {
  // Con adaptador real se construye el adaptador real (sin llave falla), nunca el cliente de prueba.
  const fila_ = {
    ...fila("openai_compatible"),
    url_base: "https://api.ejemplo.test/v1",
    variable_llave: "AUDITORIA_LLAVE_X",
  };
  assertEquals(
    codigoDe(() =>
      crearCliente(fila_, { modo: "real" }, {
        entorno: "pruebas",
        clientePrueba: clienteFalso,
        depsClientes: { leerVariable: () => undefined },
      })
    ),
    "llave_faltante",
  );
});

Deno.test("adaptadores reales: rechazados en simulado, delegados en real", () => {
  for (const adaptador of ["openai_compatible", "anthropic", "gemini"] as const) {
    assertEquals(
      codigoDe(() => crearCliente(fila(adaptador), { modo: "simulado" }, { entorno: "desarrollo" })),
      "adaptador_real_en_simulado",
    );
    const cliente = crearCliente(fila(adaptador), { modo: "real" }, {
      entorno: "produccion",
      constructoresReales: { [adaptador]: () => clienteFalso },
    });
    assert(cliente === clienteFalso);
  }
});

Deno.test("adaptadores reales por defecto: usan la fila y la variable de llave", () => {
  const variables: Record<string, string> = { AUDITORIA_LLAVE_PRUEBA: "llave-falsa" };
  const deps = { leerVariable: (n: string) => variables[n] };
  const esperados = {
    openai_compatible: ClienteOpenAICompatible,
    anthropic: ClienteAnthropic,
    gemini: ClienteGemini,
  };
  for (const adaptador of ["openai_compatible", "anthropic", "gemini"] as const) {
    const fila_ = {
      ...fila(adaptador),
      url_base: "https://api.ejemplo.test/v1",
      variable_llave: "AUDITORIA_LLAVE_PRUEBA",
    };
    const cliente = crearCliente(fila_, { modo: "real" }, { entorno: "produccion", depsClientes: deps });
    assert(cliente instanceof esperados[adaptador]);
    assertEquals(
      codigoDe(() =>
        crearCliente({ ...fila_, variable_llave: "AUDITORIA_LLAVE_OTRA" }, { modo: "real" }, {
          entorno: "produccion",
          depsClientes: deps,
        })
      ),
      "llave_faltante",
    );
  }
  assert(Object.keys(constructoresReales).length === 3);
});

Deno.test("ECO_ENTORNO es obligatoria: sin opcion ni variable la fabrica lanza", () => {
  const previo = Deno.env.get("ECO_ENTORNO");
  try {
    Deno.env.delete("ECO_ENTORNO");
    assertEquals(
      codigoDe(() => crearCliente(fila("mock"), { modo: "simulado" }, { configMock })),
      "entorno_faltante",
    );
    assertEquals(
      codigoDe(() => crearCliente(fila("prueba"), { modo: "real" }, { clientePrueba: clienteFalso })),
      "entorno_faltante",
    );
    Deno.env.set("ECO_ENTORNO", "  ");
    assertEquals(
      codigoDe(() => crearCliente(fila("mock"), { modo: "simulado" }, { configMock })),
      "entorno_faltante",
    );
    assertEquals(
      codigoDe(() => crearCliente(fila("mock"), { modo: "simulado" }, { configMock, entorno: "" })),
      "entorno_faltante",
    );
  } finally {
    if (previo === undefined) Deno.env.delete("ECO_ENTORNO");
    else Deno.env.set("ECO_ENTORNO", previo);
  }
});

Deno.test("entorno: se lee de ECO_ENTORNO y un valor invalido falla", () => {
  const previo = Deno.env.get("ECO_ENTORNO");
  try {
    Deno.env.set("ECO_ENTORNO", "pruebas");
    assert(crearCliente(fila("prueba"), { modo: "real" }, { clientePrueba: clienteFalso }) === clienteFalso);
    Deno.env.set("ECO_ENTORNO", "produccion");
    assertEquals(
      codigoDe(() => crearCliente(fila("prueba"), { modo: "real" }, { clientePrueba: clienteFalso })),
      "cliente_prueba_no_permitido",
    );
    Deno.env.set("ECO_ENTORNO", "otro");
    assertEquals(
      codigoDe(() => crearCliente(fila("mock"), { modo: "simulado" }, { configMock })),
      "entorno_invalido",
    );
  } finally {
    if (previo === undefined) Deno.env.delete("ECO_ENTORNO");
    else Deno.env.set("ECO_ENTORNO", previo);
  }
});

Deno.test("adaptador o modo desconocidos fallan", () => {
  assertThrows(
    () =>
      crearCliente({ ...fila("mock"), adaptador: "x" as Adaptador }, { modo: "real" }, {
        entorno: "pruebas",
      }),
    ErrorConfiguracion,
  );
  assertThrows(
    () => crearCliente(fila("mock"), { modo: "otro" as "real" }, { entorno: "pruebas" }),
    ErrorConfiguracion,
  );
});
