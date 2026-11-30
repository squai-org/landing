# Squai — venta de programas

Lenguaje del flujo con el que una persona compra un programa de Squai desde el sitio: elige, paga y queda inscrita.

## Lenguaje

**Programa**:
Lo que Squai vende para que una persona lo curse (hoy, Squai One). Tiene un precio en cada moneda en que se vende.
_Evitar_: servicio, plan, producto, curso

**Precio**:
Lo que cuesta un programa en una moneda, con impuestos incluidos, desde una fecha de vigencia. La orden toma el precio vigente cuando se crea.
_Evitar_: tarifa, valor, plan

**Cliente**:
La persona que compra, identificada por su correo. Puede tener varias órdenes; sus datos de contacto son los del último formulario que envió.
_Evitar_: comprador, usuario, lead, inscrito

**Orden**:
La intención de comprar un programa, creada al enviar el formulario y antes de pagar. Fija el monto y la moneda que se cobran, y lleva el estado del pago.
_Evitar_: inscripción, registro, reserva, pedido

**Inscripción**:
El derecho de una persona a cursar un programa. Existe solo cuando una de sus órdenes está aprobada; sin pago aprobado no hay inscripción.
_Evitar_: registro, matrícula

**Precio de referencia**:
El precio de lista que la página muestra tachado junto al Precio vigente, con el porcentaje de descuento que separa a ambos. Es un texto de la página, editable desde el CMS; no lo cobra el sistema ni crea Órdenes.
_Evitar_: precio normal, precio anterior, precio tachado

**Factura electrónica**:
El documento que Squai emite ante la DIAN por cada Orden aprobada. Hoy se emite a mano en el portal de la DIAN mientras no haya certificado de firma digital; con los tres secretos de facturación presentes la emite el Worker. Se numera con la Resolución de numeración vigente, se identifica por su CUFE y solo cuenta como emitida cuando la DIAN la acepta.
_Evitar_: recibo, comprobante, factura de venta

**Nota crédito**:
El documento electrónico que anula una Factura electrónica ya emitida, por el mismo total y al mismo comprador. Se identifica por su CUDE. Hoy se emite a mano en el portal de la DIAN mientras no haya certificado; con la facturación automática encendida se emite con el script cuando Bold anula una venta facturada.
_Evitar_: devolución, reembolso, anulación

**Consumidor final**:
El comprador por defecto de una Factura electrónica cuando el Cliente no pidió factura a su nombre. Lleva el documento genérico `222222222222` de la DIAN.
_Evitar_: cliente anónimo, sin datos

**Resolución de numeración**:
La autorización de la DIAN que fija el prefijo, el rango de consecutivos y las fechas de vigencia de las Facturas electrónicas. Fuera de su vigencia o con el rango agotado no se factura.
_Evitar_: rango, consecutivo, resolución de facturación

**CUFE / CUDE**:
El código único, calculado con SHA-384, que identifica una Factura electrónica (CUFE) o una Nota crédito (CUDE) ante la DIAN. Con los mismos datos de entrada siempre da el mismo valor, por eso un reenvío conserva número y código.
_Evitar_: hash, id de la factura

**TRM**:
La tasa representativa del mercado (COP por USD) del día de emisión en Colombia. Convierte el monto de una Orden en USD al total en COP de su Factura electrónica.
_Evitar_: tasa de cambio, dólar del día
