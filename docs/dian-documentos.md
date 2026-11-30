# Documentos DIAN desde la línea de comandos

`scripts/dian-documents.mjs` usa el mismo módulo de documentos del Worker (`src/server/dian/`) para firmar y enviar a la DIAN. Tiene tres modos:

| Modo | Para qué | Ambiente |
|---|---|---|
| `factura` | Enviar una sola factura de prueba (primera factura aceptada) | Solo habilitación |
| `set` | Enviar el set de pruebas completo: 30 facturas, 10 notas crédito y 10 notas débito | Solo habilitación |
| `nota-credito` | Anular a mano una factura ya emitida. Es el procedimiento de la alerta `voided_invoiced` | El que diga `DIAN_CONFIG` |

El ambiente sale de `DIAN_CONFIG`: con `testSetId` es habilitación (`SendTestSetAsync` y consulta con `GetStatusZip`); sin `testSetId` es producción (`SendBillSync`).

## Variables de entorno

Las mismas tres del Worker, con los valores del ambiente al que se va a enviar. Se cargan en la sesión de la terminal, nunca en un archivo del repositorio:

```powershell
$env:DIAN_CONFIG = Get-Content -Raw C:\ruta\segura\dian-config.json
$env:DIAN_SOFTWARE_PIN = '<PIN del software propio>'
$env:DIAN_CERTIFICATE = Get-Content -Raw C:\ruta\segura\certificado.pem
```

El script nunca imprime la llave privada, el PIN ni la clave técnica.

## Preparar `DIAN_CERTIFICATE`

La entidad certificadora entrega un PKCS#12 (`.p12` o `.pfx`), que Workers no lee. Se convierte una sola vez a PEM: la llave en PKCS#8, después el certificado del firmante y después el resto de la cadena hasta la raíz. El Anexo Técnico 1.9 (sección 10.5.2) pide toda la cadena en `ds:X509Data` y en la firma XAdES. El primer certificado debe ser el del firmante; los demás se incluyen en el orden en que aparecen.

```bash
openssl pkcs12 -in certificado.p12 -nocerts -nodes | openssl pkcs8 -topk8 -nocrypt -out llave.pem
openssl pkcs12 -in certificado.p12 -clcerts -nokeys -out firmante.pem
openssl pkcs12 -in certificado.p12 -cacerts -nokeys -out cadena.pem
cat llave.pem firmante.pem cadena.pem > certificado.pem
```

Si OpenSSL 3 responde "unsupported algorithm", agregar `-legacy` a los tres comandos `pkcs12`. Si `cadena.pem` sale vacío, el `.p12` no trae la cadena: pedirla a la entidad certificadora y agregarla al final de `certificado.pem`. El contenido de `certificado.pem` es el valor del secret `DIAN_CERTIFICATE` en Previews y en Production. Después se borran los `.pem` intermedios.

## Set de pruebas de habilitación

```powershell
node scripts/dian-documents.mjs set --invoice-from 994000001 --note-from 1
```

- `--invoice-from` es obligatorio y fija el **bloque de numeración SETP del set**: las 30 facturas usan `SETP<invoice-from>` a `SETP<invoice-from + 29>`, consecutivas.
- El Worker de TEST numera desde el `from` de la resolución (`990000000`) hacia arriba, una factura por compra de prueba. Para que los dos nunca choquen, el bloque del set va en la mitad alta del rango (por ejemplo `994000001`). El script se niega a arrancar si el bloque empieza por debajo de la mitad del rango (`from + (to − from) / 2`, redondeado hacia arriba; `992500000` con la resolución de pruebas) o si se sale del `to`.
- `--note-from` es obligatorio y fija el primer consecutivo de las notas. Las notas crédito salen como `NC<note-from>` a `NC<note-from + 9>` y las débito como `ND<note-from>` a `ND<note-from + 9>`. Los prefijos se cambian con `--credit-prefix` y `--debit-prefix`.
- `--total` es el valor en COP con IVA incluido de cada documento, con hasta dos decimales (por defecto `10000`).
- Primero envía las 30 facturas y espera su estado. Después envía las notas: cada nota crédito anula una de las facturas 1 a 10 del set y cada nota débito ajusta una de las facturas 11 a 20, con su número, CUFE y fecha de emisión.
- Al final imprime una línea por documento (número, trackId, estado y errores de la DIAN) y un resumen con aceptados, rechazados y en proceso. Termina con código 0 solo si los 50 quedan aceptados.
- Si hay que repetir el set, se usa un bloque nuevo que no se haya enviado (por ejemplo `--invoice-from 994000031 --note-from 11`): la DIAN no acepta dos veces el mismo número.

Cuando el resumen muestra los 50 aceptados, el estado del set se revisa en el portal de habilitación de la DIAN, que debe marcarlo como **Aceptado**.

## Nota crédito manual por `voided_invoiced`

La alerta `invoice.alert` con motivo `voided_invoiced` sale cuando Bold anula (`VOID_APPROVED`) una venta que ya tenía factura. No hay nota crédito automática: se emite a mano con este procedimiento.

1. **Reunir los datos de la factura anulada**: número (por ejemplo `SQ1001`), CUFE, fecha de emisión (`AAAA-MM-DD`) y total en COP con IVA incluido. Salen de la fila de la factura en la tabla `electronic_documents` de D1 (`prefix` + `number`, `cufe`, `issued_at`) y del total de la Orden. `issued_at` está en UTC: la fecha de emisión es la de Colombia (UTC−5), así que una factura emitida después de las 19:00 de Colombia queda con `issued_at` del día siguiente. La fecha y el total también se ven en el catálogo de la DIAN consultando el CUFE.
   - **Comprador identificado**: si la Orden tiene `buyer_document_type`, la nota lleva el mismo comprador que la factura (su documento entra en el CUDE). Se pasan `--buyer-type` (`cc`, `ce`, `nit`, `passport`, `foreign_id` o `foreign_nit`), `--buyer-number` (`buyer_document_number`), `--buyer-name` (el nombre del Cliente), `--buyer-email` (su correo) y, solo con `nit`, `--buyer-company` (`buyer_company_name`). Con documento extranjero la nota aplica la misma exención de IVA que la factura. Sin estas opciones la nota sale a consumidor final.
   - **Orden en USD**: la factura se emitió en COP con la TRM del día de emisión, y esa TRM no queda guardada en D1. El total en COP (`PayableAmount`) y la TRM (`CalculationRate` de `PaymentExchangeRate`) se toman del XML de la factura en el catálogo de la DIAN, y se pasan como `--total` (con centavos) y `--currency USD --trm <TRM>`. La nota informa la misma tasa con la fecha de emisión de la factura.
2. **Elegir el consecutivo de la nota**: el siguiente número libre del prefijo de notas crédito (por defecto `NC`). El script no guarda las notas en D1, así que se lleva el registro de las notas emitidas fuera del sistema y se toma el siguiente.
3. **Cargar las variables de entorno de producción** (ver arriba). `DIAN_CONFIG` de producción no trae `testSetId`, y por eso la nota sale por `SendBillSync` al ambiente de producción.
4. **Emitir la nota**:

   ```powershell
   node scripts/dian-documents.mjs nota-credito --consecutive 1 `
     --invoice-number SQ1001 --invoice-cufe <CUFE de 96 caracteres> `
     --invoice-date 2026-11-20 --total 399000
   ```

   Para una factura en USD a un comprador con pasaporte:

   ```powershell
   node scripts/dian-documents.mjs nota-credito --consecutive 2 `
     --invoice-number SQ1002 --invoice-cufe <CUFE de 96 caracteres> `
     --invoice-date 2026-11-20 --total 411933.66 --currency USD --trm 4123.45 `
     --buyer-type passport --buyer-number AB123456 --buyer-name "Ana Maria Rios" --buyer-email ana@empresa.co
   ```

   `--reason` cambia el texto de la discrepancia (por defecto, anulación por reverso de la venta) y `--prefix` el prefijo de la nota.
5. **Revisar la salida**: imprime el ambiente, el número y el CUDE de la nota, la factura que anula y el estado que devuelve la DIAN. Si es `accepted`, se anota el número y el CUDE en el registro de notas emitidas.
6. **Si la DIAN la rechaza**, la salida trae los códigos y mensajes de error. Se corrige la causa y se reenvía con el mismo consecutivo, porque un documento rechazado no queda registrado en la DIAN.

La nota anula la factura completa (código de discrepancia `2`, anulación) por el mismo total, con el mismo comprador y el mismo tratamiento de IVA que la factura: 19 % incluido, o exento cuando el documento del comprador es extranjero.

Con un `DIAN_CONFIG` de habilitación (con `testSetId`), el mismo comando envía la nota a la DIAN de habilitación con `SendTestSetAsync`. Sirve para ensayar el procedimiento con una factura de TEST.

## Factura suelta de prueba

```powershell
node scripts/dian-documents.mjs factura --consecutive 994000500
```

Envía una sola factura a habilitación y consulta su estado hasta que la DIAN responde. Se usa también un número fuera de lo que ya numeró el Worker de TEST.
