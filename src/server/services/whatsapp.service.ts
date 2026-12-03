import { whatsapp } from '../../config/whatsapp';
import { whatsappAutoReply } from '../lib/copy';
import { ApiError, badRequest, forbidden, unauthorized } from '../lib/http';
import { sendWhatsAppText, verifyWhatsAppSignature } from '../lib/whatsapp';
import { whatsappWebhookSchema } from '../schemas/whatsapp-webhook.schema';
import type { Env } from '../types';

export interface WebhookVerification {
  mode: string | undefined;
  verifyToken: string | undefined;
  challenge: string | undefined;
}

export const verifyWebhookHandshake = (env: Env, query: WebhookVerification): string => {
  const secret = env.WHATSAPP_VERIFY_TOKEN;
  const valid =
    Boolean(secret) &&
    query.mode === 'subscribe' &&
    query.verifyToken === secret &&
    Boolean(query.challenge);

  if (!valid || !query.challenge) {
    throw forbidden('whatsapp_verification_failed', 'No pudimos verificar el webhook.');
  }

  return query.challenge;
};

const SILENT_MESSAGE_TYPES = new Set(['reaction', 'system', 'unsupported']);

type Defer = (task: Promise<unknown>) => void;

export const handleWhatsAppWebhook = async (
  env: Env,
  rawBody: string,
  signature: string | undefined,
  defer: Defer
): Promise<void> => {
  if (new TextEncoder().encode(rawBody).length > whatsapp.maxWebhookBodyBytes) {
    throw new ApiError(413, 'payload_too_large', 'El cuerpo de la notificacion es demasiado grande.');
  }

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
    body = JSON.parse(rawBody);
  } catch {
    throw badRequest('invalid_json', 'El cuerpo de la notificacion no es JSON valido.');
  }

  const parsed = whatsappWebhookSchema.safeParse(body);
  if (!parsed.success || parsed.data.object !== 'whatsapp_business_account') return;

  const recipients = parsed.data.entry
    .flatMap((entry) => entry.changes)
    .filter((change) => change.field === 'messages' && change.value.metadata.phone_number_id === phoneNumberId)
    .flatMap((change) => change.value.messages ?? [])
    .filter((message) => !SILENT_MESSAGE_TYPES.has(message.type))
    .map((message) => message.from);

  for (const to of recipients) {
    defer(sendWhatsAppText({ accessToken, phoneNumberId, to, body: whatsappAutoReply }));
  }
};
