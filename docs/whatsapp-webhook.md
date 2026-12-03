# Webhook de WhatsApp

Responde de forma automática a quien escribe al número de eventos de Squai (WhatsApp Cloud API).

## Qué está configurado

* URL de callback en Meta: `https://squai.io/api/whatsapp/webhook` (`GET` verifica, `POST` recibe mensajes).
* Secretos de runtime, solo en producción (Worker → Variables and Secrets, tipo Secret): `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`. No existen en el Preview de `develop`, así que ahí no se envía nada.
* Texto de la respuesta: `site.whatsapp.autoReply` en `src/content/copies.json`, editable desde Pages CMS (Datos de Squai → Webhook de WhatsApp). No es el copy del botón del sitio (`site.ui.whatsapp`).
* Versión de la Graph API: constante en `src/config/whatsapp.ts`.

## Alcance

* Cada mensaje de una persona recibe una sola respuesta, sea texto, audio, imagen, sticker, documento o ubicación. Varios mensajes en un payload, una respuesta cada uno.
* Se ignoran `reaction`, `system` y `unsupported`, las notificaciones de estado (`statuses`) y los eventos de otros objetos o de otro número.
* No guarda nada ni deduplica: una reentrega de Meta puede duplicar la respuesta.
* Responde `200` de inmediato y envía en segundo plano; un fallo de la Graph API solo queda en logs.
* Errores: `413` con cuerpo mayor a 64 KB, `500` si falta algún secreto, `401` con firma `X-Hub-Signature-256` ausente o inválida, `400` con JSON inválido.

## Confirmar en Meta

1. Cargar los cuatro secretos en el Worker de producción antes o junto con el deploy.
2. En el App Dashboard de Meta → WhatsApp → Configuration → Webhook, pulsar Verify and save con el mismo verify token.
3. Confirmar que el campo `messages` está suscrito.
4. Escribir un mensaje de prueba al número y comprobar que llega la respuesta automática; si no, revisar los logs del Worker.
