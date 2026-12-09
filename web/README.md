# ECO · Panel del creador (Persona 3)

Next.js 16 (App Router, TypeScript, Tailwind) + Supabase Auth con `@supabase/ssr`.

## Cómo correrlo en local

```bash
# 1. Base local (desde la raíz del repo; requiere Docker)
npx supabase start

# 2. Variables del panel
cp web/.env.example web/.env.local
#    NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY salen de: npx supabase status

# 3. Panel
cd web
npm install
npm run dev -- -H 127.0.0.1      # abrir http://127.0.0.1:3000
```

> **Usa `127.0.0.1:3000`, no `localhost:3000`, contra la base local.** El `site_url` de
> `supabase/config.jsonc` es `http://127.0.0.1:3000`, y el navegador trata `localhost` y
> `127.0.0.1` como sitios distintos, así que la cookie de sesión no se comparte entre ellos.
> Contra la nube, P1 configura las Redirect URLs con `http://localhost:3000`.

Correos de la base local (confirmación, enlace mágico): Mailpit en http://127.0.0.1:54324.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm test` | Pruebas unitarias (Vitest) de `lib/` |
| `npm run lint` | ESLint |
| `npm run build` | Build de producción (también revisa tipos) |

## Cómo funciona la autenticación

1. **Registro** (`app/registro`, Server Action `registrar`): llama a `supabase.auth.signUp` con
   `nombre` en los metadatos. El trigger de la base `alta_creador` crea la fila en `creadores`.
   * Nube ("Confirm email" activo): no hay sesión hasta confirmar; se muestra "Revisa tu correo".
     Al confirmar, `auditoria_al_confirmar_correo` enlaza la cuenta con un creador precargado del
     mismo correo (por ejemplo, el que creó el RSS).
   * Local (confirmación desactivada): la sesión se crea al momento y se entra directo al panel.
2. **Confirmación** (`app/auth/confirmar/route.ts`): acepta `?token_hash=&type=` (`verifyOtp`) o
   `?code=` (PKCE, `exchangeCodeForSession`). Redirige con un `Location` **relativo**, para no cambiar de host.
3. **Inicio de sesión** (`app/ingresar`, Server Action `ingresar`): `signInWithPassword` y redirección
   a `?next=`, que antes pasa por `rutaSegura()` para evitar redirecciones abiertas.
4. **Cierre de sesión** (Server Action `salir`): `signOut({ scope: "local" })`, que solo cierra este navegador.
5. **Sesión en cookies**: `@supabase/ssr` guarda la sesión en cookies. `proxy.ts` (el antiguo
   middleware) corre antes de cada página, **renueva el token** si venció (`getClaims()`) y:
   * sin sesión en `/panel/*` → `/ingresar?next=...`
   * con sesión en `/ingresar` o `/registro` → `/panel`
6. **Defensa en profundidad**: `app/panel/layout.tsx` vuelve a comprobar la sesión en el servidor.

## Identificar al creador: `obtenerTitular()`

`lib/titular.ts`. Lee `creadores` con el JWT del creador. La RLS ("creador ve su perfil":
`user_id = auth.uid()`) solo devuelve su propia fila. **Nunca** se usa un id que venga del
navegador. Resultados posibles: `sin_sesion`, `sin_titular` (cuenta sin fila de creador) u `ok`.
`requerirTitular()` es la variante que usan las páginas que necesitan al titular, sí o sí.

## Reglas de seguridad del panel

* Solo la llave **publishable**. En `web/` nunca van `service_role`/secret ni `INGESTA_SECRET`.
* Toda lectura usa las listas de `lib/columnas.ts`, nunca `select *`. Una prueba garantiza que ninguna
  lista pida `canario`, `canario_insertado_en`, `pregunta`, `comprador_id`, `api_key_id`, etc.
* `cacheComponents` está desactivado a propósito (`next.config.ts`): toda página que lee la sesión se
  renderiza dinámicamente, sin caché compartida entre usuarios.

## Estructura

```
web/
├── proxy.ts                  refresco de sesión + protección de rutas
├── app/
│   ├── auth/acciones.ts      Server Actions: registrar, ingresar, salir
│   ├── auth/confirmar/       callback del correo
│   ├── ingresar/ registro/   formularios (Client Components con useActionState)
│   └── panel/                layout protegido, resumen y secciones (en construcción)
├── components/               Campo, Aviso, EnConstruccion
└── lib/
    ├── supabase/             clientes navegador/servidor, entorno y sesión del proxy
    ├── titular.ts            obtenerTitular()
    ├── columnas.ts           columnas permitidas por tabla
    ├── rutas.ts errores.ts validacion.ts   funciones puras (con pruebas *.test.ts)
```

## Estado por etapas

| Etapa | Contenido | Estado |
|---|---|---|
| 1 | Next.js + Auth + estructura del panel | ✅ |
| 2 | Obras, reglas y perfil | ⬜ |
| 3 | Consultas e ingresos | ⬜ |
| 4 | Reparto de pagos (migración SQL + pg_cron, PR a P1) | ⬜ |
| 5 | Auditoría (P4) | ⬜ |
