const SHA256_BYTES = 32;

export const fromHex = (hex: string): Uint8Array | null => {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

export const verifyHmacSha256Hex = async (
  keyBytes: Uint8Array,
  signatureHex: string,
  data: BufferSource
): Promise<boolean> => {
  const expected = fromHex(signatureHex.trim());
  if (!expected || expected.length !== SHA256_BYTES) return false;

  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, expected, data);
};
