import { whatsapp } from '../../config/whatsapp';

const SIGNATURE_PREFIX = 'sha256=';
const SHA256_BYTES = 32;

const fromHex = (hex: string): Uint8Array | null => {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

export const verifyWhatsAppSignature = async (
  appSecret: string,
  rawBody: string,
  signature: string | undefined | null
): Promise<boolean> => {
  if (!signature?.startsWith(SIGNATURE_PREFIX)) return false;

  const expected = fromHex(signature.slice(SIGNATURE_PREFIX.length).trim());
  if (!expected || expected.length !== SHA256_BYTES) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );

  return crypto.subtle.verify('HMAC', key, expected, new TextEncoder().encode(rawBody));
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
