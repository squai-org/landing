import { forbidden } from '../lib/http';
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
