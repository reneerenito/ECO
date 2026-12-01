# ECO · Guía de arranque de la Persona 1 (datos e ingesta)

Eres la dueña del esquema. Tu trabajo del **Día 1** es que nadie quede bloqueado: base de datos
con tablas, datos de prueba y contratos listos. Este repositorio ya trae todo eso escrito; aquí está
el orden para ponerlo a andar.

```
eco/
├── supabase/
│   ├── migrations/        ← esquema, RLS, Storage y buscar_fragmentos   (tuyo)
│   ├── seed.sql           ← datos de prueba de Ana                      (tuyo)
│   ├── functions/obras/   ← Edge Function POST /obras                   (tuyo)
│   ├── functions/_shared/ ← fragmentar, extraer texto, embeddings        (tuyo; P2 reutiliza embeddings.ts)
│   └── CLAUDE.md          ← instrucciones para Claude Code en tu módulo
├── n8n/rss_a_obras.json   ← workflow RSS → /obras                       (tuyo)
├── docs/openapi.yaml      ← contratos de la API (P2 y P4 ajustan los suyos)
├── docs/contratos.md      ← qué tabla escribe cada quien + buscar_fragmentos
├── .kiro/specs/datos-ingesta/  ← spec de tu módulo para Kiro
└── web/                   ← vacío: es de la Persona 3
```

---

## Día 1, paso a paso

### 0. Instala lo necesario (una sola vez)

* Git, Node.js 20 o superior y **Docker Desktop** (Supabase local corre en Docker).
* Supabase CLI: se usa con `npx supabase …`, no hace falta instalarlo global.
* Cuentas: [supabase.com](https://supabase.com) y n8n (cloud o Docker).

### 1. Crea el repositorio del equipo

```bash
cd eco
git init && git add . && git commit -m "Esqueleto de ECO: esquema, /obras y contratos"
# crea el repo vacío en GitHub y luego:
git remote add origin https://github.com/TU-USUARIO/eco.git
git push -u origin main
```

Invita a las otras 3 personas. Protege `main` para que todo entre por PR (acuerdo 3).

### 2. Levanta Supabase en tu computadora

```bash
npx supabase init          # crea supabase/config.toml (si pregunta por VS Code/Deno, di que sí)
```

Abre `supabase/config.toml` y agrega al final:

```toml
[functions.obras]
verify_jwt = false   # /obras valida su propia autenticación (JWT del creador o llave de ingesta)
```

Luego:

```bash
npx supabase start         # la primera vez tarda: descarga las imágenes de Docker
npx supabase db reset      # aplica las 4 migraciones y carga seed.sql
```

`supabase start` imprime la **API URL**, la **anon key** y la **service_role key**. Guárdalas.
Abre Studio en http://127.0.0.1:54323 y revisa que existan las 8 tablas con datos de Ana.

### 3. Prueba tu contrato con la Persona 2

En Studio → SQL Editor:

```sql
select titulo, regla, precio_por_consulta, left(contenido, 80)
from buscar_fragmentos('¿Cuánto dinero necesito en mi fondo de emergencia?', 3);
```

Debes ver fragmentos de Ana (de pago y libres) y **nunca** la obra prohibida.

### 4. Corre la Edge Function `/obras`

Crea `supabase/functions/.env` (no se sube a Git):

```
INGESTA_SECRET=pon-aqui-un-secreto-largo
EMBEDDINGS_EN_LINEA=20
```

```bash
npx supabase functions serve --env-file supabase/functions/.env
```

En otra terminal, registra una obra como lo haría n8n:

```bash
curl -i -X POST http://127.0.0.1:54321/functions/v1/obras \
  -H "x-eco-ingesta-key: pon-aqui-un-secreto-largo" \
  -H "Content-Type: application/json" \
  -d '{"creador_id":"a0000000-0000-4000-8000-000000000001",
       "titulo":"Tarjetas de crédito sin miedo",
       "contenido":"<p>Paga el total cada mes y no solo el mínimo.</p><p>Usa la tarjeta como medio de pago, no como crédito.</p>",
       "regla":"de_pago","precio_por_consulta":0.02}'
```

Respuesta esperada: `201` con `hash_sha256`, `sellado_en`, `num_fragmentos` y
`fragmentos_sin_embedding: 0`. Si repites el mismo comando debe responder `409 obra_duplicada`.

Sube un archivo (PDF, .docx, .md o .txt):

```bash
curl -i -X POST http://127.0.0.1:54321/functions/v1/obras \
  -H "x-eco-ingesta-key: pon-aqui-un-secreto-largo" \
  -F creador_id=a0000000-0000-4000-8000-000000000001 \
  -F titulo="Mi guía en PDF" -F regla=libre \
  -F archivo=@/ruta/a/tu/archivo.pdf
```

Los fragmentos del seed vienen sin embedding. Calcúlalos con:

```bash
curl -X POST "http://127.0.0.1:54321/functions/v1/obras/reindexar?limite=50" \
  -H "x-eco-ingesta-key: pon-aqui-un-secreto-largo"
```

### 5. Crea el proyecto compartido en la nube

```bash
npx supabase login
npx supabase link --project-ref TU_PROJECT_REF      # está en la URL del proyecto
npx supabase db push --include-seed                  # migraciones + datos de prueba
npx supabase secrets set INGESTA_SECRET=otro-secreto-largo
npx supabase functions deploy obras --no-verify-jwt
```

### 6. Entrega al equipo (esto es lo que los desbloquea)

Manda por el canal del equipo:

* URL del proyecto y **anon key** (es pública; la usa el panel de P3).
* La **service_role key** y el `INGESTA_SECRET` solo por un canal privado: dan acceso total.
* `docs/contratos.md` (IDs fijos de Ana, quién escribe cada tabla) y `docs/openapi.yaml`.
* A la Persona 2: que use `supabase/functions/_shared/embeddings.ts` para la pregunta, si no los
  vectores no son comparables.
* A la Persona 3: el registro con Auth crea solo el creador; si se registra con `ana@ejemplo.com`
  queda enlazada a Ana con todas sus obras.

### 7. Workflow de n8n (RSS → /obras)

1. En n8n: *Import from file* → `n8n/rss_a_obras.json`.
2. Crea una credencial **Header Auth** llamada `ECO ingesta`: Name `x-eco-ingesta-key`,
   Value = tu `INGESTA_SECRET`. Asígnala a los 3 nodos HTTP.
3. En el nodo **Config** cambia `base_url` por `https://TU-PROYECTO.supabase.co/functions/v1`.
4. Ponle un feed a Ana: `update creadores set rss_url = 'https://…/feed' where email = 'ana@ejemplo.com';`
5. Ejecuta el workflow a mano. Los artículos nuevos entran con la regla por defecto de Ana
   (`de_pago`); los repetidos responden 409 y se ignoran. Al final calcula embeddings pendientes.
6. Exporta el workflow y súbelo al repo si lo cambias (acuerdo 5).

---

## Semana 1: lista de verificación

- [ ] Tablas, RLS y seed aplicados en local y en el proyecto compartido
- [ ] `buscar_fragmentos` probado con y sin embedding
- [ ] `POST /obras` con JSON, con archivo, con URL y duplicado (409)
- [ ] `reindexar` deja `pendientes: 0`
- [ ] Workflow n8n importado y probado con un feed real
- [ ] Pruebas unitarias en verde: `deno test supabase/functions/_shared/`

## Semana 2: integración 1 → 2

Registrar una obra nueva con `/obras` y que la Persona 2 la encuentre con `/consulta`. Esa es tu
prueba "con datos reales de otro módulo" de la definición de terminado.

## Cuando alguien te pida un cambio de esquema

Nunca edites una migración ya aplicada. Crea una nueva:

```bash
npx supabase migration new agrega_columna_x
# escribe el SQL, prueba con: npx supabase db reset
```

Avisa al equipo antes de `db push` al proyecto compartido.

## Decisiones que ya tomé por ti (puedes cambiarlas)

* **Embeddings con gte-small** de Supabase (384 dimensiones): gratis, sin llave de OpenAI.
* **Sello de tiempo** = hora del servidor en `sellado_en` + hash SHA-256. Para la exposición
  basta; un sello externo verificable (OpenTimestamps) sería la mejora futura.
* **Audio, video e imagen** se registran (original + hash + sello) pero no se transcriben: es fase
  posterior, como dice la guía.
* **Precios** en USD por consulta con 4 decimales (`0.0200`). Son supuestos a validar.
* **Embeddings en línea**: los primeros 20 fragmentos de cada obra se calculan al subirla; el resto
  lo completa `/obras/reindexar` (n8n lo llama al final de cada corrida). Así una obra larga no
  revienta el límite de tiempo de la Edge Function.
