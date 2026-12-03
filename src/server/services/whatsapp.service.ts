import { whatsappAutoReply } from '../lib/copy';
import type { defer as deferFactory } from '../lib/background';
import { ApiError, badRequest, forbidden, unauthorized } from '../lib/http';
import { sendWhatsAppText, verifyWhatsAppSignature } from '../lib/whatsapp';
import { whatsappMessagesChangeSchema, whatsappWebhookEnvelopeSchema } from '../schemas/whatsapp-webhook.schema';
import type { Env } from '../types';

export interface WebhookVerification {
  mode: string | undefined;
  verifyToken: string | undefined;
  challenge: string | undefined;
}

export const verifyWebhookHandshake = (env: Env, query: WebhookVerification): string => {
  const secret = env.WHATSAPP_VERIFY_TOKEN;
  const valid = Boolean(secret) && query.mode === 'subscribe' && query.verifyToken === secret;

  if (!valid || !query.challenge) {
    throw forbidden('whatsapp_verification_failed', 'No pudimos verificar el webhook.');
  }

  return query.challenge;
};

const SILENT_MESSAGE_TYPES = new Set(['reaction', 'system', 'unsupported']);

type Defer = ReturnType<typeof deferFactory>;

export const handleWhatsAppWebhook = async (
  env: Env,
  rawBody: Uint8Array,
  signature: string | undefined,
  defer: Defer
): Promise<void> => {
  const { WHATSAPP_APP_SECRET: appSecret, WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId } = env;

  if (!appSecret || !accessToken || !phoneNumberId) {
    console.error('Faltan secretos de WhatsApp: WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN y WHATSAPP_PHONE_NUMBER_ID.');
    throw new ApiError(500, 'whatsapp_not_configured', 'El webhook de WhatsApp no esta configurado.');
  }

  if (!(await verifyWhatsAppSignature(appSecret, rawBody, signature))) {
    console.warn('Webhook de WhatsApp con firma invalida');
    throw unauthorized('invalid_signature', 'Firma no valida.');
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    throw badRequest('invalid_json', 'El cuerpo de la notificacion no es JSON valido.');
  }

  const envelope = whatsappWebhookEnvelopeSchema.safeParse(body);
  if (!envelope.success || envelope.data.object !== 'whatsapp_business_account') return;

  const recipients = envelope.data.entry
    .flatMap((entry) => entry.changes)
    .flatMap((change) => {
      const parsed = whatsappMessagesChangeSchema.safeParse(change);
      return parsed.success && parsed.data.value.metadata.phone_number_id === phoneNumberId
        ? (parsed.data.value.messages ?? [])
        : [];
    })
    .filter((message) => !SILENT_MESSAGE_TYPES.has(message.type))
    .map((message) => message.from);

  for (const to of recipients) {
    defer(sendWhatsAppText({ accessToken, phoneNumberId, to, body: whatsappAutoReply }));
  }
};
