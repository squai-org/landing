import { whatsapp } from '../../config/whatsapp';
import { verifyHmacSha256Hex } from './hmac';

const SIGNATURE_PREFIX = 'sha256=';
export const verifyWhatsAppSignature = async (
  appSecret: string,
  rawBody: Uint8Array,
  signature: string | undefined | null
): Promise<boolean> => {
  if (!signature?.startsWith(SIGNATURE_PREFIX)) return false;

  return verifyHmacSha256Hex(
    new TextEncoder().encode(appSecret),
    signature.slice(SIGNATURE_PREFIX.length),
    rawBody
  );
};

export interface WhatsAppTextInput {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  body: string;
}

export const sendWhatsAppText = async ({ accessToken, phoneNumberId, to, body }: WhatsAppTextInput) => {
  const response = await fetch(
    `${whatsapp.graphApiOrigin}/${whatsapp.graphApiVersion}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { body },
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`La Graph API de WhatsApp respondio ${response.status}: ${await response.text()}`);
  }
};
