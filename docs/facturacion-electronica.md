# Facturación electrónica

Squai emite las Facturas electrónicas a mano en el portal gratuito de la DIAN mientras no tenga el certificado de firma digital. El flujo automático está implementado pero apagado. Este documento explica el estado actual, cada flujo, la operación manual y cómo activar el flujo automático.

## Estado actual

La facturación automática está **apagada**. Se enciende solo cuando están presentes los tres secretos: `DIAN_CONFIG`, `DIAN_CERTIFICATE` y `DIAN_SOFTWARE_PIN`. Si falta cualquiera, el modo es `off` (`src/server/services/invoicing-mode.ts`). Con los tres presentes, `DIAN_CONFIG` o la Resolución de numeración inválidos dan el modo `invalid`.

Qué deja de ejecutarse con la facturación apagada:

- La Orden aprobada no reserva consecutivo ni llama a la DIAN ni a la TRM. Solo deja el log `invoice.skipped` con `reason: "no_config"`.
- El cron de cada 5 minutos no reintenta facturas, no lanza la alerta `stuck` y no busca correos de factura pendientes. Sigue enviando confirmaciones y recuperaciones.
- El correo de confirmación no consulta ni adjunta factura.
- La anulación de una venta no consulta `electronic_documents` ni lanza `voided_invoiced`.

No se borró nada: el módulo DIAN (`src/server/dian/`), las tablas, las migraciones, los campos de facturación del checkout y la plantilla `src/emails/invoice.html` siguen en el repo. El checkout sigue guardando los datos de facturación opcionales del comprador.

## Flujos implementados

Todos corren solo con la facturación encendida.

- **Factura al aprobar.** Cuando Bold aprueba una Orden, `invoiceApprovedOrder` reserva el siguiente consecutivo de la Resolución de numeración (prefijo y rango salen de `DIAN_CONFIG`), arma el documento, lo firma con XAdES y lo envía a la DIAN. Solo cuenta como emitida cuando la DIAN la acepta. Cada Orden tiene como máximo una factura.
- **Comprador identificado y Consumidor final.** Si el Cliente dio tipo y número de documento (`cc`, `ce`, `nit`, `passport`, `foreign_id`, `foreign_nit`), la factura va a su nombre o a la razón social del NIT. Sin documento va a Consumidor final (`222222222222`). Con documento extranjero el IVA es exento.
- **USD con TRM.** Una Orden en USD se factura en COP con la TRM del día de emisión en Colombia, tomada del dataset de datos.gov.co. El IVA del 19 % va incluido en el valor cobrado.
- **Reintentos y alertas.** En producción el cron reintenta cada 5 minutos las facturas `pending` o `sent` sin tocar hace más de 10 minutos, con el mismo número, fecha y CUFE. Si el documento ya tiene CUFE, primero consulta `GetStatus`. Los valores están en `invoiceRetry` (`src/config/dian.ts`). Los Previews de `develop` no tienen cron: en TEST no hay reintentos ni alerta `stuck`.
- **Correo y adjunto.** La factura aceptada viaja como ZIP adjunto al correo de confirmación si alcanza a estar lista en 4 segundos. Si no, sale en un segundo correo con la plantilla de Brevo `invoice` (`email.templates.invoice`, publicada desde `src/emails/invoice.html`). En `email_messages` la marca `includes_invoice` y la fila de tipo `invoice` evitan enviarla dos veces.
- **Notas crédito y débito.** El módulo DIAN las construye y las firma, pero ningún flujo del Worker las emite sola. No hay Nota crédito automática: si Bold anula (`VOID_APPROVED`) una Orden ya facturada, sale la alerta `voided_invoiced` y la nota se emite con el script.
- **Script de línea de comandos.** `scripts/dian-documents.mjs` usa el mismo módulo para firmar y enviar a la DIAN desde la terminal. Sus modos son `factura` (una factura de prueba), `set` (el set de pruebas de habilitación) y `nota-credito` (anular a mano una factura ya emitida). El ambiente sale de `DIAN_CONFIG`: con `testSetId` es habilitación (`SendTestSetAsync` y `GetStatusZip`), sin `testSetId` es producción (`SendBillSync`). El script nunca imprime la llave privada, el PIN ni la clave técnica.

### Eventos

El Worker publica los eventos de facturación con `publishEvent` (`src/server/lib/events.ts`): un `console.log` con un objeto que Workers Logs indexa por campos (`event`, `reason`, `orderId`).

| Evento | Motivo o etapa | Qué significa |
|---|---|---|
| `invoice.skipped` | `no_config` | La facturación está apagada. No es una alerta. |
| `invoice.alert` | `rejected` | La DIAN rechazó la factura. Trae `errors`. El cron no la reintenta. Se corrige la causa y se reenvía a mano. |
| `invoice.alert` | `stuck` | Una factura lleva más de 24 h sin aceptarse. Sale una vez por documento. Se revisa el log `invoice.attempt` de esa Orden. Si la causa es de la DIAN aplica la contingencia de 48 h (art. 616-1 ET). |
| `invoice.alert` | `resolution_invalid` | `DIAN_CONFIG` inválido, resolución vencida o rango agotado. La facturación queda apagada para esa Orden. |
| `invoice.alert` | `voided_invoiced` | Bold anuló una Orden que ya tenía factura. Se emite la Nota crédito con el script. |
| `invoice.failure` | `retry`, `attachment`, `email` | El cron no pudo reintentar, no se armó el ZIP o Brevo no envió el correo. No son alertas: el cron reintenta. |

Los errores de la DIAN pueden repetir el documento del comprador. Antes de llegar a los logs y a `electronic_documents.errors`, ese número se reemplaza por `[documento del comprador]`. Una factura cuya Orden ya no está aprobada no se envía ni se reenvía.

## Operación manual

Mientras la facturación esté apagada, el equipo factura **todas** las Órdenes aprobadas por periodo en el portal de la DIAN. La vista `manual_invoices` (migración `0015`) lista las Órdenes `approved` y `voided`, con estas columnas. SQLite no garantiza el orden de una vista, así que cada consulta de este documento termina en `ORDER BY confirmed_at`:

| Columna | Para qué sirve |
|---|---|
| `order_id`, `status`, `confirmed_at` | Orden, estado y fecha en UTC. En `approved` es la fecha de aprobación. En `voided` es la fecha de la anulación, porque anular sobrescribe `confirmed_at`: la fecha y la TRM de la factura original salen del registro de facturas manuales del equipo en el portal de la DIAN. |
| `program_code`, `program_description` | Línea de la factura. |
| `amount`, `currency`, `payment_method` | Valor con IVA incluido (entero en COP o USD) y medio de pago. |
| `customer_name`, `customer_email`, `customer_phone` | Contacto del Cliente, para enviarle la factura. |
| `buyer_document_type`, `buyer_document_number`, `buyer_company_name` | Datos de facturación que dejó el Cliente. Vienen vacíos si no los dio. |
| `bill_to` | A quién se factura: `Consumidor final` sin documento, la razón social con NIT, o el nombre del Cliente con otro documento. |

La vista no marca qué Órdenes ya se facturaron. El control es el periodo: se filtra por fecha de aprobación y se factura cada periodo una sola vez.

Se consulta desde la terminal con `pnpm exec wrangler d1 execute DB --remote --command "<consulta>"`, o pegando la consulta en la pestaña Console de la base `squai` en el dashboard de D1. `confirmed_at` está en UTC: un periodo de Colombia (UTC−5) empieza a las 05:00 UTC del primer día y termina a las 05:00 UTC del día siguiente al último.

Todas las Órdenes aprobadas de diciembre de 2026, para facturar el periodo:

```sql
SELECT order_id, confirmed_at, program_code, program_description, amount, currency, payment_method, customer_name, customer_email, customer_phone, buyer_document_type, buyer_document_number, buyer_company_name, bill_to FROM manual_invoices WHERE status = 'approved' AND confirmed_at >= '2026-12-01T05:00:00.000Z' AND confirmed_at < '2027-01-01T05:00:00.000Z' ORDER BY confirmed_at;
```

### Consumidor final

Una Orden con `bill_to = 'Consumidor final'` (sin `buyer_document_type`) se factura a Consumidor final: documento genérico `222222222222`, nombre `Consumidor final`. El correo del Cliente se usa solo para enviarle la factura.

```sql
SELECT order_id, confirmed_at, program_description, amount, currency, payment_method, customer_email FROM manual_invoices WHERE status = 'approved' AND buyer_document_type IS NULL AND confirmed_at >= '2026-12-01T05:00:00.000Z' AND confirmed_at < '2027-01-01T05:00:00.000Z' ORDER BY confirmed_at;
```

Las que sí dieron documento se facturan a su nombre, con el tipo y el número de `buyer_document_type` y `buyer_document_number`, y la razón social de `buyer_company_name` cuando el tipo es `nit`:

```sql
SELECT order_id, confirmed_at, program_description, amount, currency, payment_method, bill_to, buyer_document_type, buyer_document_number, buyer_company_name, customer_email FROM manual_invoices WHERE status = 'approved' AND buyer_document_type IS NOT NULL AND confirmed_at >= '2026-12-01T05:00:00.000Z' AND confirmed_at < '2027-01-01T05:00:00.000Z' ORDER BY confirmed_at;
```

### Órdenes en USD

La factura de una Orden en USD se emite en COP con la TRM del día de la venta en Colombia. La vista no convierte ni conoce la TRM. `fecha_venta` es el día en Colombia de la aprobación:

```sql
SELECT order_id, date(confirmed_at, '-5 hours') AS fecha_venta, program_description, amount, currency, bill_to, customer_email FROM manual_invoices WHERE status = 'approved' AND currency = 'USD' AND confirmed_at >= '2026-12-01T05:00:00.000Z' AND confirmed_at < '2027-01-01T05:00:00.000Z' ORDER BY confirmed_at;
```

Pasos para cada fila:

1. Buscar la TRM de `fecha_venta` en https://www.datos.gov.co/resource/32sa-8pi3.json (la misma fuente que usa el flujo automático) o en el sitio de la Superintendencia Financiera.
2. Total en COP = `amount` × TRM, con el IVA del 19 % incluido. Los pesos llevan dos decimales.
3. En el portal de la DIAN, emitir la factura en COP por ese total e informar la TRM y la fecha. Con documento extranjero (`passport`, `foreign_id`, `foreign_nit`) la factura va exenta de IVA.

### Nota crédito manual para Órdenes anuladas

Una Orden `voided` (Bold la anuló) que ya tenía factura lleva una Nota crédito por el mismo total y al mismo comprador. Si la factura nunca se emitió, no hay nada que anular.

```sql
SELECT order_id, confirmed_at, amount, currency, bill_to, buyer_document_type, buyer_document_number, customer_email FROM manual_invoices WHERE status = 'voided' AND confirmed_at >= '2026-12-01T05:00:00.000Z' AND confirmed_at < '2027-01-01T05:00:00.000Z' ORDER BY confirmed_at;
```

En el portal de la DIAN se emite la Nota crédito (concepto de anulación) sobre la factura de esa Orden, con el mismo comprador y el mismo total en COP con que se facturó. `confirmed_at` de una Orden `voided` es la fecha de la anulación, no la de la factura: la fecha de emisión y, en USD, la TRM de la factura original se toman del registro de facturas manuales del equipo en el portal de la DIAN. Para una Orden en USD se usa esa TRM, no la de hoy ni la de la anulación. Las notas manuales y las facturas manuales llevan un registro propio fuera del sistema, porque no quedan en D1.

Con el flujo automático encendido, la Nota crédito de una factura emitida por el Worker se emite con el script (ver "Nota crédito por script").

## Cómo activarla

Antes de empezar se necesita el certificado de firma digital (PKCS#12), el PIN del software propio y la Resolución de numeración del software propio.

1. **Convertir el certificado a PEM.** La entidad certificadora entrega un `.p12` o `.pfx`, que Workers no lee. Se convierte una sola vez: la llave en PKCS#8, el certificado del firmante y el resto de la cadena hasta la raíz. El Anexo Técnico 1.9 (sección 10.5.2) pide toda la cadena en `ds:X509Data` y en la firma XAdES, con el firmante primero.

   ```bash
   openssl pkcs12 -in certificado.p12 -nocerts -nodes | openssl pkcs8 -topk8 -nocrypt -out llave.pem
   openssl pkcs12 -in certificado.p12 -clcerts -nokeys -out firmante.pem
   openssl pkcs12 -in certificado.p12 -cacerts -nokeys -out cadena.pem
   cat llave.pem firmante.pem cadena.pem > certificado.pem
   ```

   Si OpenSSL 3 responde "unsupported algorithm", se agrega `-legacy` a los tres comandos `pkcs12`. Si `cadena.pem` sale vacío, el `.p12` no trae la cadena: se pide a la entidad certificadora y se agrega al final de `certificado.pem`. Al terminar se borran los `.pem` intermedios.
2. **Coordinar prefijo y rango con las facturas manuales.** Las facturas emitidas a mano no están en `electronic_documents` y el portal gratuito puede usar otra Resolución de numeración. Antes de cargar `DIAN_CONFIG`, se fija el prefijo y el rango de la Resolución del software propio para que no repitan ningún consecutivo ya emitido a mano. Un consecutivo repetido hace que la DIAN rechace la factura.
3. **Pasar el set de pruebas de habilitación.** Con un `DIAN_CONFIG` de habilitación (con `testSetId`) y los tres secretos cargados en la sesión de la terminal, nunca en un archivo del repositorio:

   ```powershell
   $env:DIAN_CONFIG = Get-Content -Raw C:\ruta\segura\dian-config.json
   $env:DIAN_SOFTWARE_PIN = '<PIN del software propio>'
   $env:DIAN_CERTIFICATE = Get-Content -Raw C:\ruta\segura\certificado.pem
   node scripts/dian-documents.mjs set --invoice-from 994000001 --note-from 1
   ```

   - `--invoice-from` es obligatorio y fija el bloque de numeración SETP del set: las 30 facturas usan `SETP<invoice-from>` a `SETP<invoice-from + 29>`. El Worker de TEST numera desde el `from` de la resolución hacia arriba. Para que nunca choquen, el bloque del set va en la mitad alta del rango, y el script se niega a arrancar si empieza por debajo de la mitad o se sale del `to`.
   - `--note-from` es obligatorio y fija el primer consecutivo de las notas: crédito `NC<note-from>` a `NC<note-from + 9>` y débito `ND<note-from>` a `ND<note-from + 9>`. `--credit-prefix`, `--debit-prefix` y `--total` (por defecto `10000`) los cambian.
   - Envía 30 facturas, 10 notas crédito y 10 notas débito. Termina con código 0 solo si los 50 quedan aceptados, e imprime una línea por documento con número, trackId, estado y errores.
   - Si hay que repetirlo se usa un bloque nuevo, por ejemplo `--invoice-from 994000031 --note-from 11`, porque la DIAN no acepta dos veces el mismo número.
   - Con los 50 aceptados, el portal de habilitación de la DIAN debe marcar el set como **Aceptado**.
   - Para una sola factura de prueba, `node scripts/dian-documents.mjs factura --consecutive 994000500` (también con un número fuera de lo que ya numeró el Worker de TEST).
4. **Cargar los tres secretos** en Previews (con el `DIAN_CONFIG` de habilitación) y en Production (con el de producción, sin `testSetId`): `DIAN_CONFIG` (JSON con `url`, `softwareId`, `testSetId` solo en habilitación, `issuerAddress` y la `resolution` con número, prefijo, rango, vigencia y clave técnica), `DIAN_CERTIFICATE` (el contenido de `certificado.pem`) y `DIAN_SOFTWARE_PIN`. Con los tres presentes el modo pasa de `off` a `on` sin otro cambio, y las Órdenes aprobadas a partir de ahí se facturan solas. A partir de entonces las Órdenes anteriores se siguen facturando a mano.
5. **Publicar la plantilla de Brevo `invoice`** desde `src/emails/invoice.html` y poner su id en `email.templates.invoice` (`src/config/email.ts`). Si la plantilla no existe, la factura viaja solo adjunta a la confirmación. Si se cambia el HTML hay que volver a publicar la plantilla.
6. **Crear el Monitor de `invoice.alert`** (ver más abajo).

### Nota crédito por script

La alerta `voided_invoiced` no tiene nota automática. Se emite a mano con el script:

1. **Reunir los datos de la factura anulada:** número (por ejemplo `SQ1001`), CUFE, fecha de emisión (`AAAA-MM-DD`) y total en COP con IVA incluido. Salen de la fila de `electronic_documents` (`prefix` + `number`, `cufe`, `issued_at`) y del total de la Orden. `issued_at` está en UTC: la fecha de emisión es la de Colombia (UTC−5), así que una factura emitida después de las 19:00 de Colombia queda con `issued_at` del día siguiente.
   - **Comprador identificado:** la nota lleva el mismo comprador que la factura. Se pasan `--buyer-type` (`cc`, `ce`, `nit`, `passport`, `foreign_id` o `foreign_nit`), `--buyer-number`, `--buyer-name`, `--buyer-email` y, solo con `nit`, `--buyer-company`. Sin estas opciones la nota sale a Consumidor final.
   - **Orden en USD:** la TRM de la factura no queda guardada en D1. El total en COP (`PayableAmount`) y la TRM (`CalculationRate` de `PaymentExchangeRate`) se toman del XML de la factura en el catálogo de la DIAN, y se pasan como `--total` (con centavos) y `--currency USD --trm <TRM>`.
2. **Elegir el consecutivo:** el siguiente número libre del prefijo de notas crédito (por defecto `NC`). El script no guarda las notas en D1, así que el registro de notas emitidas se lleva fuera del sistema.
3. **Cargar las variables de producción** como en el paso 3 de la activación. Sin `testSetId` la nota sale por `SendBillSync` a producción.
4. **Emitir la nota:**

   ```powershell
   node scripts/dian-documents.mjs nota-credito --consecutive 1 `
     --invoice-number SQ1001 --invoice-cufe <CUFE de 96 caracteres> `
     --invoice-date 2026-11-20 --total 399000
   ```

   `--reason` cambia el texto de la discrepancia y `--prefix` el prefijo de la nota. La nota anula la factura completa (código de discrepancia `2`) por el mismo total, con el mismo comprador y el mismo IVA: 19 % incluido, o exento con documento extranjero.
5. **Revisar la salida:** imprime el ambiente, el número y el CUDE de la nota, la factura que anula y el estado de la DIAN. Con `accepted` se anotan el número y el CUDE. Si la DIAN la rechaza, trae códigos y mensajes: se corrige la causa y se reenvía con el mismo consecutivo, porque un documento rechazado no queda registrado.

Con un `DIAN_CONFIG` de habilitación el mismo comando ensaya el procedimiento con una factura de TEST, con `SendTestSetAsync`.

### Monitor de `invoice.alert`

Cloudflare Monitors sobre Workers Logs avisa por correo sin gastar envíos de Brevo y sin cambiar `wrangler.jsonc`. Workers Logs ya está activo (`observability.enabled`) y el Worker se llama `landing-page`. Pasos verificados contra la documentación de Cloudflare el 2026-11-30; donde la documentación no da el nombre exacto de un control, se indica **(confirmar en pantalla)**.

1. **Confirmar el nombre del campo.** Dashboard de Cloudflare > Workers & Pages > `landing-page` > Observability. En el Query Builder, pestaña Events, buscar un evento de facturación ya emitido y anotar la ruta exacta del campo `event`. Si todavía no hay eventos, se hace antes la prueba del aviso (abajo) en TEST.
2. **Crear el Monitor.** Dashboard > Alerts > Monitors > Create a Monitor. Método **Threshold**. Consulta: dataset Workers Logs (si no aparece en la lista, el plan no lo ofrece: pasar a la alternativa), métrica `COUNT`, filtros con AND por el Worker `landing-page` y por el campo del paso anterior igual a `invoice.alert`. Se comprueba con la vista previa antes de guardar.
3. **Detección y frecuencia.** Ventana `15m`, operador `>`, umbral `0`. Intervalo de ejecución igual o menor que la ventana (`10m` si el dashboard exige ese mínimo). Repetir la notificación cada `1h`.
4. **Nombre y destino.** `Facturación DIAN - invoice.alert`, con destino Email (hasta 20 direcciones) o webhook.

El correo del Monitor no dice qué motivo disparó la alerta: se mira en Observability > Events, filtrando `event` = `invoice.alert` y leyendo `reason`, `orderId`, `number` y `errors`.

Límites: en el plan Free la retención de Workers Logs es de 3 días y 200.000 eventos por día; desde el 1 de diciembre de 2026 se cobra con el precio de Cloudflare Observability; la documentación no dice si el plan Free ofrece Monitors; y el muestreo por cabecera puede omitir eventos (hoy `wrangler.jsonc` no configura muestreo).

Prueba del aviso, en TEST (Preview de `develop`): se cargan en Preview los tres secretos (un certificado de prueba, un PIN y un `DIAN_CONFIG` con la resolución vencida, es decir, `validTo` en el pasado), porque sin certificado o sin PIN el modo es `off` y la alerta no sale; se hace una compra con Bold sandbox, se confirma que el log muestra `invoice.alert` con motivo `resolution_invalid` y que llegó el correo del Monitor (si el Monitor filtra el Worker de producción, se crea uno igual para el Preview), y se restauran los secretos que tenía Preview antes de la prueba.

Alternativa solo si Monitors no está disponible: el binding `send_email`, que enviaría el correo desde `publishEvent` a una dirección verificada en Email Routing. Agrega un binding a `wrangler.jsonc`, así que necesita aprobación, y después hay que correr `pnpm cf-typegen`.
