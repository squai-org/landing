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

Si el entorno no tiene `DIAN_CONFIG`, cada Orden aprobada deja `invoice.skipped` con `reason: "no_config"`: la facturación está apagada y no se crea documento. No es una alerta.

Las fallas que no son de la DIAN salen como `invoice.failure` con `stage` y `detail`: `retry` (el cron no pudo reintentar la factura), `attachment` (no se pudo armar el ZIP de la factura para el correo) y `email` (Brevo no envió el correo de la factura). No son alertas: el cron reintenta, y la factura llega en un segundo correo si no alcanzó a ir en la confirmación.

Los errores de la DIAN pueden repetir el documento del comprador. Antes de llegar a los logs y a `electronic_documents.errors`, ese número se reemplaza por `[documento del comprador]`.

En el cron, una factura cuya Orden ya no está aprobada (por ejemplo, anulada por Bold) no se envía ni se reenvía.

## Reintentos

En producción, el cron cada 5 minutos reintenta las facturas `pending` o `sent` que no se tocan hace más de 10 minutos. Si el documento ya tiene CUFE, primero consulta `GetStatus` y solo reenvía si la DIAN no lo tiene aceptado ni rechazado. Cada reenvío usa la misma fecha, el mismo número y el mismo CUFE. Los valores están en `invoiceRetry` (`src/config/dian.ts`).

Los Previews de `develop` no tienen Cron Trigger: en TEST no hay reintentos ni alerta `stuck`, solo el intento en línea y su log.

## Opción 1: Cloudflare Monitors sobre Workers Logs

Es la opción elegida porque no exige cambiar `wrangler.jsonc`. Workers Logs ya está activo (`observability.enabled` en `wrangler.jsonc`), y el Worker se llama `landing-page`. `publishEvent` escribe cada evento como objeto con `console.log`, y Workers Logs extrae e indexa sus claves (`event`, `reason`, `orderId`, …) como campos filtrables.

Pasos verificados contra la documentación de Cloudflare el 2026-11-30. Donde la documentación no da el nombre exacto de un control, se indica **(confirmar en pantalla)**.

### Paso 0: confirmar el nombre del campo

1. Dashboard de Cloudflare > **Workers & Pages** > `landing-page` > **Observability**.
2. En el Query Builder, pestaña **Events**, buscar un evento de facturación ya emitido (por ejemplo un `invoice.attempt`).
3. Anotar la ruta exacta del campo `event` tal como la muestra el dashboard. El Monitor debe filtrar por ese nombre. La documentación no dice si las claves propias aparecen como `event` o bajo otro prefijo.

Si todavía no hay eventos (la facturación está apagada mientras no exista `DIAN_CONFIG`), hacer primero la **Prueba del aviso** de abajo en TEST.

### Crear el Monitor

1. Dashboard > **Alerts** > **Monitors** > **Create a Monitor**.
2. Método de detección: **Threshold**.
3. Consulta, con el constructor visual:
   - **Dataset scope**: la cuenta.
   - **Dataset**: Workers Logs. Si no aparece en la lista, el plan no lo ofrece: pasar a la opción 2.
   - **Metric**: `COUNT`.
   - **Filters** (se combinan con AND):
     - el Worker `landing-page` (nombre del campo: confirmar en pantalla);
     - el campo del paso 0 igual a `invoice.alert`.
   - Usar la vista previa para comprobar que la consulta encuentra el evento antes de guardar.
4. Detección:
   - **Evaluation window**: `15m`.
   - **Comparison operator**: `>`.
   - **Threshold**: `0`.
5. Frecuencia:
   - **Execution interval**: igual o menor que la ventana. Si el dashboard exige un mínimo de 10 minutos (como en los datasets de Log Explorer), usar `10m`.
   - **Repeat notification interval**: `1h`, que es el valor por defecto. El rango permitido va de 1 minuto a `168h`.
6. Nombre: `Facturación DIAN - invoice.alert`. Descripción: `Rechazo, factura atascada, resolución inválida o anulación de una venta facturada. Ver docs/alertas-facturacion.md`.
7. Destino: **Email**, con hasta 20 direcciones. También se puede usar un webhook; PagerDuty exige un plan Business o superior.
8. **Create**.

El correo del Monitor no dice qué motivo disparó la alerta. Para verlo, ir a Observability > Events, filtrar `event` = `invoice.alert` y leer `reason`, `orderId`, `number` y `errors`.

Límites:
- **Retención en el plan Free:** 3 días y 200.000 eventos por día.
- **Precio:** desde el 1 de diciembre de 2026, Workers Logs se cobra con el precio de Cloudflare Observability (https://developers.cloudflare.com/observability/pricing/).
- **Monitors en el plan Free:** la documentación no lo dice. Solo indica que los datasets dependen del plan, y si Workers Logs no aparece en el paso 3, se pasa a la opción 2.
- **Muestreo:** el muestreo por cabecera puede omitir eventos. Hoy `wrangler.jsonc` no configura muestreo.

Fuentes:
- https://developers.cloudflare.com/notifications/monitors/
- https://developers.cloudflare.com/workers/observability/logs/workers-logs/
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
