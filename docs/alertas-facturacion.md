# Alertas de facturación electrónica

El Worker publica todos los eventos de facturación por un único punto, `publishEvent` en `src/server/lib/events.ts`. Cada evento se escribe como un objeto con `console.log`, y Workers Logs indexa sus propiedades (`event`, `reason`, `orderId`, …) como campos. Este documento explica cómo convertir el evento `invoice.alert` en un aviso por correo sin gastar envíos de Brevo.

## Qué alertas existen

Todas salen como `{"event":"invoice.alert","reason":"<motivo>", ...}` con `orderId` y, cuando hay documento, `number` (prefijo y consecutivo) y `cufe`.

| Motivo | Cuándo sale | Qué hacer |
|---|---|---|
| `rejected` | La DIAN rechazó la factura. Trae `errors` con los códigos de la DIAN. El cron no la reintenta. | Corregir la causa y reenviar a mano. |
| `stuck` | Una factura lleva más de 24 h sin aceptarse. Sale una sola vez por documento. | Revisar el log `invoice.attempt` de esa Orden (DIAN caída, certificado o PIN sin cargar). Si la causa es de la DIAN, aplica la contingencia de 48 h (art. 616-1 ET). |
| `resolution_invalid` | `DIAN_CONFIG` es inválido, la resolución está vencida o se agotó el rango. La facturación queda apagada. | Cargar una configuración válida en el entorno. |
| `voided_invoiced` | Bold anuló (`VOID_APPROVED`) una Orden que ya tenía factura. No se emite nota crédito automática. | Emitir la nota crédito a mano con el script. |

Las fallas que no son de la DIAN salen como `invoice.failure` con `stage` y `detail`: `retry` (el cron no pudo reintentar la factura), `attachment` (no se pudo armar el ZIP de la factura para el correo) y `email` (Brevo no envió el correo de la factura). No son alertas: el cron reintenta, y la factura llega en un segundo correo si no alcanzó a ir en la confirmación.

Los errores de la DIAN pueden repetir el documento del comprador. Antes de llegar a los logs y a `electronic_documents.errors`, ese número se reemplaza por `[documento del comprador]`.

En el cron, una factura cuya Orden ya no está aprobada (por ejemplo, anulada por Bold) no se envía ni se reenvía.

## Reintentos

En producción, el cron cada 5 minutos reintenta las facturas `pending` o `sent` que no se tocan hace más de 10 minutos. Si el documento ya tiene CUFE, primero consulta `GetStatus` y solo reenvía si la DIAN no lo tiene aceptado ni rechazado. Cada reenvío usa la misma fecha, el mismo número y el mismo CUFE. Los valores están en `invoiceRetry` (`src/config/dian.ts`).

Los Previews de `develop` no tienen Cron Trigger: en TEST no hay reintentos ni alerta `stuck`, solo el intento en línea y su log.

## Opción 1: Cloudflare Monitors sobre Workers Logs

Es la opción elegida porque no exige cambiar `wrangler.jsonc`. Workers Logs ya está activo (`observability.enabled`).

1. En el dashboard de Cloudflare, abrir **Workers & Pages**, elegir el Worker de producción, pestaña **Observability**, y en **Events** buscar un evento `invoice.alert`. Confirmar que `event` aparece como campo propio.
2. Ir a **Alerts > Monitors > Create a Monitor**, con el dataset de Workers Logs.
3. Filtros:
   - El Worker de producción.
   - `event` igual a `invoice.alert`.
4. Detección por umbral: conteo mayor que `0` en una ventana de 15 minutos. Intervalo de repetición del aviso: el que se prefiera (por defecto 1 h).
5. Destino: correo (hasta 20 direcciones, disponible en todos los planes) o webhook.
6. Guardar y hacer la prueba de la sección siguiente.

Límites a tener en cuenta: en el plan Free, Workers Logs guarda 3 días y 200.000 eventos por día. La documentación no dice de forma explícita que Monitors esté disponible para ese dataset en el plan Free; si el dashboard no lo ofrece, pasar a la opción 2. Cloudflare anunció cambios de precio de Observability desde el 1 de diciembre de 2026.

Fuentes:
- https://developers.cloudflare.com/notifications/monitors/
- https://developers.cloudflare.com/workers/observability/logs/workers-logs/#alert-on-application-events
- https://developers.cloudflare.com/workers/observability/query-builder/

## Prueba del aviso

La forma más simple de generar un `invoice.alert` real sin tocar una factura válida es en TEST (Preview de `develop`):

1. Cargar en Preview un `DIAN_CONFIG` con la resolución vencida (`validTo` en el pasado).
2. Hacer una compra con Bold sandbox. La Orden se aprueba, la confirmación sale y el log muestra `invoice.alert` con motivo `resolution_invalid`.
3. Confirmar que llegó el correo del Monitor (si el Monitor filtra el Worker de producción, crear uno igual para el Preview o quitar ese filtro durante la prueba).
4. Restaurar el `DIAN_CONFIG` correcto.

## Opción 2: binding `send_email`

Solo si Monitors no está disponible. Envía un correo propio desde el Worker a una dirección verificada en Email Routing; en el plan Free solo se puede enviar a direcciones verificadas de la cuenta. Requiere aprobación para editar `wrangler.jsonc`, porque agrega un binding:

```jsonc
"send_email": [
  { "name": "ALERT_EMAIL", "destination_address": "<dirección verificada>" }
]
```

Después de editarlo hay que correr `pnpm cf-typegen`, y `publishEvent` enviaría el correo con `env.ALERT_EMAIL.send({ to, from, subject, text })` cuando el evento sea `invoice.alert`. El remitente debe ser de un dominio habilitado en Email Service.

Fuentes:
- https://developers.cloudflare.com/email-service/configuration/send-bindings/
- https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
- https://developers.cloudflare.com/email-service/platform/pricing/
