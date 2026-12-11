# Analítica del embudo de conversión

Umami (conteo y embudos) y Microsoft Clarity (grabaciones y filtros) se cargan solo en `squai.io` y solo en las páginas de `analytics.pages` (`src/config/analytics.ts`): `/servicios/squai-one` y `/gracias`. Con los scripts bloqueados o ausentes, `track()` no hace nada y el formulario y el pago funcionan igual.

Los eventos salen de `src/lib/funnel-client.ts`. Ninguno envía nombre, correo, teléfono ni documento: los únicos datos son `origin`, `field` y `currency`. El pago aprobado se sigue contando desde D1, no desde la analítica.

## Eventos

| Evento | Cuándo | Datos |
| --- | --- | --- |
| `cta_click` | Click en un CTA hacia la Inscripción. Cada CTA declara su sección con `data-cta-origin` | `origin`: `header`, `inicio`, `video-hero` (CTA «Inscribirme» de la pantalla final del video del hero), `logros`, `datos-clave`, `temario`, `como-funciona`, `equipo-one`, `presentacion` |
| `video_play` | Cada vez que arranca una reproducción del video del hero: al abrirlo y con «Volver a ver» | — |
| `video_complete` | Cada vez que el video del hero termina | — |
| `checkout_view` | La Inscripción entra en pantalla (una vez por visita) | — |
| `form_start` | Primer campo tocado del formulario (una vez) | `field`: nombre del campo, nunca su valor |
| `submit` | El servidor acepta un envío válido y devuelve la sesión de pago | `currency` |
| `bold_open` | Se abre el modal de Bold (también al reintentar) | — |
| `bold_close` | La persona cierra el modal de Bold sin pago aprobado (con pago aprobado Bold redirige a `/gracias`) | — |

El último paso del embudo es la vista de `/gracias`, que Umami ya cuenta como pageview.

Clarity recibe solo el nombre del evento, sin datos.

## Embudo en Umami (acción del dueño)

En Umami: Funnels → Create funnel, ventana de 1 día, con estos pasos en orden:

1. Evento `cta_click`
2. Evento `checkout_view`
3. Evento `form_start`
4. Evento `submit`
5. Evento `bold_open`
6. URL `/gracias`

`bold_close` no es un paso: se usa aparte para medir cuántos abandonan en el modal. Para ver el origen que más convierte, segmentar el paso 1 por la propiedad `origin`.

## Orígenes permitidos en la CSP

`src/integrations/csp-headers.mjs` agrega estos orígenes a la política (no se escriben a mano en `public/_headers`):

- Umami Cloud: el script se sirve desde `https://cloud.umami.is` (`script-src`) y envía los datos a `https://gateway.umami.is` (`connect-src`) por defecto. Fuente: https://docs.umami.is/docs/bypass-ad-blockers
- Microsoft Clarity: la guía oficial de CSP pide permitir `https://*.clarity.ms` y `https://c.bing.com` en `script-src`, `connect-src` e `img-src`. Fuente: https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-csp

## Antes de mergear a `main`

- Desactivar las cookies de Clarity en su panel (Settings → Setup).
- Aprobar el texto de privacidad (sección «Cookies y analítica»).
- Crear el embudo de Umami de arriba.
