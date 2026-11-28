import { TEST_PUBLIC_KEY_PEM } from './dian-certificate';

export const between = (xml: string, open: string, close: string): string => {
  const start = xml.indexOf(open);
  const end = xml.indexOf(close, start);
  if (start < 0 || end < 0) throw new Error(`No se encontro ${open}`);
  return xml.slice(start, end + close.length);
};

const sha256Base64 = async (text: string) =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))));

const fromBase64 = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export const sha384Hex = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-384', new TextEncoder().encode(text))), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

export const verifyEnvelopedSignature = async (xml: string, rootTag: string) => {
  const body = xml.replace(/^<\?xml[^>]*\?>/, '');
  const rootNamespaces = (new RegExp(`^<${rootTag} ([^>]*?) xsi:schemaLocation=`).exec(body)?.[1] ?? '').trim();
  const inScope = (fragment: string, tag: string) => fragment.replace(`<${tag}`, `<${tag} ${rootNamespaces}`);

  const signature = between(body, '<ds:Signature ', '</ds:Signature>');
  const signedInfo = between(body, '<ds:SignedInfo>', '</ds:SignedInfo>');
  const signedProperties = between(body, '<xades:SignedProperties ', '</xades:SignedProperties>');
  const digestValues = [...signedInfo.matchAll(/<ds:DigestValue>([^<]+)</g)].map((match) => match[1]);
  const expectedDigests = [
    await sha256Base64(body.replace(signature, '')),
    await sha256Base64(inScope(between(body, '<ds:KeyInfo ', '</ds:KeyInfo>'), 'ds:KeyInfo')),
    await sha256Base64(inScope(signedProperties, 'xades:SignedProperties')),
  ];

  const publicKey = await crypto.subtle.importKey(
    'spki',
    fromBase64(TEST_PUBLIC_KEY_PEM.replace(/-----[A-Z ]+-----|\s/g, '')),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signatureValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    fromBase64(/<ds:SignatureValue[^>]*>([^<]+)</.exec(xml)?.[1] ?? ''),
    new TextEncoder().encode(inScope(signedInfo, 'ds:SignedInfo')),
  );

  return { rootNamespaces, digestValues, expectedDigests, signatureValid, signedProperties, body };
};
