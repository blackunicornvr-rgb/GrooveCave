# Despliegue de GrooveCave en Cloudflare Pages

La landing y el endpoint de lista de espera usan Cloudflare Pages Functions + D1 + Turnstile. Supabase ya no forma parte del flujo del formulario.

## 1. Crear la base D1

En Cloudflare Dashboard: **Workers & Pages → D1 SQL Database → Create database**. Elige un nombre, por ejemplo `groovecave-waitlist`.

Abre la base en el panel SQL y ejecuta el contenido de `db/schema.sql`.

## 2. Vincular D1 a Pages

Abre tu proyecto de Pages → **Settings → Functions → D1 database bindings**. Añade un binding:

- Variable name: `GROOVECAVE_DB`
- D1 database: la base que acabas de crear

Guarda y vuelve a desplegar el proyecto.

## 3. Configurar Turnstile

En **Cloudflare Dashboard → Turnstile**, crea un widget para el dominio de la web. Añade a las variables de entorno de Pages (Production y Preview):

- `TURNSTILE_SITE_KEY`: la clave del sitio (variable pública)
- `TURNSTILE_SECRET_KEY`: la clave secreta (configúrala como secret; no la añadas al repositorio)

En `web/index.html`, sustituye `TU_TURNSTILE_SITE_KEY` por la site key. No publiques nunca la secret key.

## 4. Ajustes de Pages

Con el repositorio conectado:

- Rama de producción: `main`
- Directorio raíz: `web`
- Comando de compilación: vacío
- Directorio de salida: `.`

Pages detecta las funciones en `web/functions/` con esta raíz. La ruta del endpoint es `POST /api/waitlist`.

## 5. Plataforma: audio, administración y votaciones

Además de lo anterior, la plataforma completa necesita:

**Binding R2** (Settings → Functions → R2 bucket bindings):

- Variable name: `AUDIO_BUCKET` (también se acepta `GROOVECAVE_AUDIO`)
- Bucket: `groovecave-audio` (ya creado)

**Secrets** (Settings → Variables and Secrets, tipo *Secret*, en Production y Preview):

- `ADMIN_TOKEN`: token largo y aleatorio (mín. 24 caracteres) para entrar en `/admin.html`.
- `VOTE_SECRET`: otro valor largo y aleatorio para firmar las cookies de votación.
- `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET` (opcionales): solo sirven con una app de Spotify con acceso ampliado. Desde febrero de 2026, las apps en modo desarrollo ya no reciben el número de seguidores ni el sello. La verificación principal usa la API pública de Deezer, que no necesita claves.

Puedes generar valores aleatorios con `openssl rand -hex 32`.

**Tienda (opcional, para cobrar con tarjeta):**

- `STRIPE_SECRET_KEY` (secret): clave secreta de tu cuenta de Stripe (`sk_live_…`, o `sk_test_…` para pruebas).
- `STRIPE_WEBHOOK_SECRET` (secret): en Stripe → Developers → Webhooks, crea un endpoint `https://<tu-dominio>/api/shop/webhook` con los eventos `checkout.session.completed` y `checkout.session.expired`, y copia su «Signing secret» (`whsec_…`).
- `COMMISSION_PERCENT` (texto, opcional): comisión de GrooveCave por venta de merch. Por defecto es el 10%.
- `TICKET_COMMISSION_PERCENT` (texto, opcional): comisión de GrooveCave por entrada de concierto, que paga la banda (se descuenta de lo que se le transfiere). Por defecto es el 5%.
- Las entradas usan el mismo endpoint de webhook (`/api/shop/webhook`) y la misma clave de Stripe: no hay que configurar nada más. Para reembolsar un concierto cancelado, la clave de Stripe necesita permiso de escritura en «Refunds» (si usas una clave restringida).

Sin Stripe, el botón «Comprar» lleva al enlace de compra externo que ponga cada banda (Bandcamp, su web…).

**Emails automáticos (opcional, recomendado):** se envían con [Resend](https://resend.com), que tiene plan gratuito. Verifica tu dominio en Resend y añade:

- `RESEND_API_KEY` (secret).
- `MAIL_FROM` (texto): por ejemplo `GrooveCave <hola@tudominio.es>`.

Con ellos se envían automáticamente la clave a cada banda aprobada, el aviso de pedido nuevo a la banda y el enlace para que un oyente restablezca su contraseña. Sin ellos, el panel te muestra la clave para enviarla a mano y puede generar enlaces de recuperación para los oyentes.

## Antes de abrir al público

1. **Datos legales:** rellena `web/legal/datos-titular.js` (titular, NIF, domicilio y email). Hasta entonces, las páginas legales muestran esos datos resaltados como «pendiente». Los textos son una base razonable para España (RGPD, LOPDGDD, LSSI y ley de consumidores), pero conviene que los revise un profesional, sobre todo las condiciones de venta si activas Stripe.
2. **Imagen al compartir:** la portada usa `https://groovecave.pages.dev/assets/og-groovecave.png`. Si usas un dominio propio, cambia esa URL en `index.html`.

**Base de datos:** ejecuta en orden `db/migrations/0002_plataforma.sql` `db/migrations/0003_perfiles_banda.sql`, `db/migrations/0004_criterio_independientes.sql` `db/migrations/0005_tienda_oyentes_estadisticas.sql` `db/migrations/0006_recuperar_contrasena.sql` `db/migrations/0007_denuncias.sql` y `db/migrations/0008_entradas.sql` en la consola de D1 (es aditiva; `db/schema.sql` contiene el esquema completo para bases nuevas).

## 6. Comprobar el despliegue

Después del deploy, prueba el formulario con datos de prueba y revisa **D1 → Console** para confirmar que se añadió una fila. No se ofrece endpoint público de lectura; consulta las solicitudes desde el panel autenticado de D1.

## Seguridad y privacidad

- El navegador no recibe una clave de base de datos: las escrituras las realiza la Pages Function.
- Turnstile se verifica en servidor y el campo trampa descarta bots simples.
- Antes de recoger datos reales, publica un aviso de privacidad que identifique responsable, finalidad, retención, derechos y contacto, adecuado a tu jurisdicción.
- No guardes información sensible en el campo libre. Define un plazo para borrar solicitudes antiguas.
- Considera configurar reglas de rate limiting para `POST /api/waitlist` si recibes abuso.

Si antes habías creado una tabla de prueba en Supabase, este flujo no la utiliza.

## Reproductor de demostración

El catálogo del reproductor vive en `web/player.js`. Las pistas actuales son tonos sintetizados localmente para probar controles e interacción; no son música publicada ni contenido de artistas. Para usar audio autorizado, añade a cada pista una URL `src` y sus metadatos editoriales y sustituye los datos de ejemplo. Antes de abrir un catálogo real, implementa almacenamiento/CDN, derechos de acceso, derechos musicales y telemetría de escucha en el backend; no expongas enlaces privados o credenciales en el navegador.

El reproductor incluye búsqueda, favoritos locales, cola, aleatorio, repetición (desactivada/cola/pista), volumen y silencio, recuperación de la posición, controles multimedia compatibles, atajos de teclado y una vista ampliada accesible. Las preferencias se guardan solo en el almacenamiento local del navegador. Los atajos globales no interfieren con campos de formulario ni controles enfocables.

## Tema visual psicodélico suave

`web/theme-psychedelic.css` añade una capa estética inspirada en funk/psicodelia 60s–70s (acentos cálidos, toques neón, instrumentos y texturas), sin saturar la lectura. Mantiene la estructura original de la landing y evita cambios agresivos de contraste.

Los fondos difuminados usan ilustraciones SVG originales en `web/assets/`, sin dependencias externas. Se aplican con baja opacidad en el hero, catálogo, comunidad, arena y formulario para mantener el texto legible.

## Cómo funciona la plataforma

1. **Registro de bandas** (`#bandas`): entra una banda si tiene **menos de 100.000 seguidores O no tiene contrato con una multinacional** (Universal, Sony, Warner o sus sellos). La comprobación es automática:
   - Con el enlace de Deezer de la banda se leen sus fans y el sello de sus 6 últimos discos. Si supera los 100.000 y publica con una multinacional, se rechaza al momento.
   - Si solo se encuentra por nombre, no se rechaza (puede ser otra banda con el mismo nombre): el panel lo marca para revisión.
   - Si Deezer no responde, se decide con lo declarado y el panel lo indica.
   - Al inscribirse en un concurso se vuelve a verificar si la última comprobación tiene más de 30 días. El panel también tiene un botón «Volver a verificar».
   Las bandas quedan pendientes hasta que se aprueban en `/admin.html`.
2. **Clave de banda:** al aprobar, el panel muestra una clave privada (`gc_…`) una sola vez. Envíasela a la banda; en la base solo se guarda su hash.
3. **Perfil público** (`/bandas/<nombre>`): cada banda aprobada tiene su página con foto, bio, enlaces (Instagram, YouTube, Bandcamp, web), canciones en cola y su trayectoria en concursos. Se genera en el servidor, así que al compartir el enlace en redes se ve la foto y la descripción.
4. **Portal de banda** (`/banda.html`): con su clave la banda edita su perfil y su foto, sube canciones (máx. 25 MB, revisadas antes de publicarse), se inscribe en la Banda del Mes y se ofrece para tocar canciones IA ganadoras.
5. **Banda del Mes:** se crea el concurso en el panel; las bandas se inscriben con una canción publicada; la comunidad puntúa de 1 a 5. Al cerrarlo, gana la mejor media por género y la mejor absoluta (mínimo 3 valoraciones).
6. **Concurso de canciones IA:** un concurso por género. Cualquiera envía su canción IA; tras aprobarla entra en votación. Al cerrar, las bandas se ofrecen desde su portal y en el panel se asigna la banda, fecha y sala del directo, que aparece publicado en la web.
7. **Votos:** cada navegador activa su voto una vez con Turnstile y recibe una cookie firmada (HttpOnly). Máximo 3 sesiones nuevas por conexión al día y límite de peticiones. Es una protección razonable para un MVP, no un sistema de identidad: para premios con valor económico conviene añadir verificación por email o cuentas.

El audio solo se sirve si está aprobado (`/api/audio/…`, con soporte de avance por rangos); el panel de administración puede escuchar lo pendiente con su token.

## Desarrollo local y pruebas

Requiere Node 22.5 o superior (usa `node:sqlite`, sin dependencias):

```bash
npm test                              # pruebas de la API
node tests/dev-server.mjs --seed      # web + API en http://localhost:8788 con datos de ejemplo
```

El servidor local simula D1, R2, Turnstile y Spotify. El token de admin local se muestra al arrancar.

## Cuentas de oyente, tienda y estadísticas

- **Cuentas de oyente** (`/cuenta.html`): registro con email y contraseña (PBKDF2, sesión con cookie HttpOnly de 30 días). Permiten guardar favoritos (♡), seguir bandas, crear listas y votar en los concursos sin repetir la comprobación anti-spam: cada cuenta vale un solo voto por entrada. El oyente puede borrar su cuenta y todos sus datos.
- **Entradas para conciertos** (`/conciertos` y en cada perfil de banda): cada banda publica sus conciertos desde su portal (fecha, sala, precio y aforo). El fan compra hasta 6 entradas con Stripe, las ve al momento con su código QR (`/entradas/pedido/<sesión>`) y las recibe por email; cada entrada tiene su propia página `/entradas/<código>`. Una compra sin pagar reserva plaza 31 minutos. En la puerta, la banda escanea el QR desde su portal con la cámara del móvil (o escribe el código) y cada entrada solo vale una vez. Si la banda cancela, el panel reembolsa a todos con un botón. El panel muestra lo que se debe a cada banda (95% por defecto) para pagárselo tras el concierto.
- **Tienda** (`/tienda.html` y en cada perfil de banda): cada banda gestiona sus productos desde su portal (precio, stock, foto, enlace externo). Con Stripe, GrooveCave cobra, guarda la dirección de envío y la banda ve el pedido en su portal para enviarlo. En el panel de administración ves lo que debes a cada banda (venta menos comisión) y lo marcas como pagado.
- **Estadísticas** (portal de banda): escuchas (cuentan a partir de 30 segundos, una por persona, canción y día), visitas al perfil (sin contar bots de redes sociales), seguidores en GrooveCave, favoritos por canción y ventas. Se guardan agregadas por día, sin datos personales.

## Estructura de la app (diseño «cueva cálida»)

La web pública es una app de una sola página (`web/index.html` + `web/app/`). La música sigue sonando mientras navegas.

- `app/design.css`: sistema de diseño (colores, tipografía Bricolage Grotesque + Inter, grano, componentes, versión móvil).
- `app/core.js`: rutas sin recarga, utilidades, portadas generadas y color de cada banda sacado de su foto.
- `app/player.js`: reproductor con cola, aleatorio, repetir, pantalla completa, controles en la pantalla de bloqueo (Media Session), atajos de teclado (espacio, ←/→, Mayús+←/→, L, /) y el punto donde te quedaste.
- `app/views.js` y `app/components.js`: pantallas de Inicio, Buscar, Género, Banda, Biblioteca, Concursos, Conciertos, Tienda y Para bandas.
- Rutas: `/`, `/buscar`, `/genero/<género>`, `/bandas/<nombre>`, `/biblioteca`, `/concursos`, `/tienda`, `/para-bandas`. Cloudflare Pages sirve `index.html` en cualquier ruta sin archivo (modo SPA), así que **no debe existir un `404.html`** en `web/`.
- `/bandas/<nombre>` lo genera una Function que devuelve la app con el perfil ya cargado y las etiquetas para compartir en redes.
- Las páginas `cuenta.html` (recuperar o borrar la cuenta), `banda.html` (portal), `admin.html` y `legal/` se mantienen aparte con la misma estética (`app/bridge.css`).

## Denuncias de contenido

Cada canción, banda y producto tiene un botón «Denunciar» (⚑). Quien denuncia elige el motivo (derechos de autor, contenido ofensivo, spam, suplantación, contenido ilegal u otro) y lo explica. Sin sesión de oyente pasa la comprobación anti-spam; para derechos de autor se pide un email de contacto. Máximo 10 denuncias por conexión y hora.

En `/admin.html`, apartado **Denuncias**, ves las abiertas (con el audio si es una canción) y puedes:

- **Retirar** el contenido: la canción o el producto dejan de publicarse, o la banda queda suspendida. Se cierran todas las denuncias sobre ese contenido.
- **Descartar** la denuncia, con una nota opcional.

Para recibir un email con cada denuncia nueva, añade la variable `ADMIN_EMAIL` (texto) en Cloudflare, además de Resend (`RESEND_API_KEY` y `MAIL_FROM`).

## Copias de seguridad

Hay tres capas:

1. **Time Travel de D1 (ya activo, sin hacer nada):** Cloudflare guarda el historial de la base y permite volver a cualquier minuto de los últimos 7 días (30 en el plan de pago): `npx wrangler d1 time-travel restore groovecave --timestamp=2026-12-09T10:00:00Z`.
2. **Copia diaria automática en R2:** el workflow `.github/workflows/copia-base-datos.yml` exporta cada noche la base completa (`.sql.gz`) al bucket privado `groovecave-backups` (carpeta `d1/`) y borra las de más de 90 días. Para activarlo, una sola vez:
   - En Cloudflare → **My Profile → API Tokens → Create Token → Custom token**, con permisos de cuenta **D1: Edit** y **Workers R2 Storage: Edit**. Copia el token.
   - En GitHub → el repositorio → **Settings → Secrets and variables → Actions → New repository secret**: crea `CLOUDFLARE_API_TOKEN` (el token) y `CLOUDFLARE_ACCOUNT_ID` (el id de tu cuenta, que aparece en la URL del panel de Cloudflare y en Workers & Pages → Overview).
   - En **Actions → Copia de la base de datos → Run workflow** lanza la primera copia para comprobar que funciona.
3. **Copia manual desde el panel:** botón «Descargar copia» en `/admin.html` (JSON con todas las tablas).

**Restaurar una copia de R2** (en una base nueva, para no pisar la actual): descarga el archivo desde R2, descomprímelo con `gunzip` y ejecuta `npx wrangler d1 create groovecave-restaurada` y `npx wrangler d1 execute groovecave-restaurada --remote --file=groovecave-AAAAMMDD-HHMM.sql`. Después cambia el binding `GROOVECAVE_DB` de Pages a la base restaurada.
