import { fromBase64, importSigningKey, sha256Base64, toBase64 } from './crypto.ts';

export interface CertificateIdentity {
  certificateBase64: string;
  certificateSha256: string;
  issuerName: string;
  serialNumber: string;
}

export interface SigningCertificate extends CertificateIdentity {
  privateKey: CryptoKey;
  chain: CertificateIdentity[];
}

interface DerValue {
  tag: number;
  start: number;
  end: number;
  next: number;
}

const readDer = (bytes: Uint8Array, offset: number): DerValue => {
  const tag = bytes[offset] ?? -1;
  let lengthByte = bytes[offset + 1] ?? 0;
  let start = offset + 2;
  let length = lengthByte;
  if (lengthByte & 0x80) {
    const lengthOctets = lengthByte & 0x7f;
    length = 0;
    for (let index = 0; index < lengthOctets; index += 1) length = length * 256 + (bytes[start + index] ?? 0);
    start += lengthOctets;
  }
  if (tag < 0 || start + length > bytes.length) throw new Error('Certificado DER invalido');
  return { tag, start, end: start + length, next: start + length };
};

const children = (bytes: Uint8Array, parent: DerValue): DerValue[] => {
  const values: DerValue[] = [];
  for (let offset = parent.start; offset < parent.end; offset = values.at(-1)?.next ?? parent.end) {
    values.push(readDer(bytes, offset));
  }
  return values;
};

const at = <T>(values: T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new Error('Certificado DER incompleto');
  return value;
};

const ATTRIBUTE_NAMES: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.5': 'SERIALNUMBER',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.9': 'STREET',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '1.2.840.113549.1.9.1': 'E',
};

const decodeOid = (bytes: Uint8Array): string => {
  const arcs: number[] = [];
  let value = 0;
  for (const byte of bytes) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      arcs.push(value);
      value = 0;
    }
  }
  const [first = 0, ...rest] = arcs;
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80];
  return [...head, ...rest].join('.');
};

const UTF8_STRING = 0x0c;
const BMP_STRING = 0x1e;

const decodeString = (tag: number, bytes: Uint8Array): string => {
  if (tag === UTF8_STRING) return new TextDecoder().decode(bytes);
  if (tag === BMP_STRING) {
    let text = '';
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      text += String.fromCharCode(((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0));
    }
    return text;
  }
  return String.fromCharCode(...bytes);
};

const escapeDnValue = (value: string): string =>
  value.replace(/[,+"\\<>;=]/g, (char) => `\\${char}`).replace(/^[ #]/, (char) => `\\${char}`).replace(/ $/, '\\ ');

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const distinguishedName = (bytes: Uint8Array, name: DerValue): string =>
  children(bytes, name)
    .map((rdn) =>
      children(bytes, rdn)
        .map((pair) => {
          const [oid, value] = children(bytes, pair);
          if (!oid || !value) throw new Error('Nombre del certificado invalido');
          const identifier = decodeOid(bytes.subarray(oid.start, oid.end));
          const shortName = ATTRIBUTE_NAMES[identifier];
          if (!shortName) return `${identifier}=#${hexOf(bytes.subarray(oid.next, value.end))}`;
          return `${shortName}=${escapeDnValue(decodeString(value.tag, bytes.subarray(value.start, value.end)))}`;
        })
        .join('+'),
    )
    .reverse()
    .join(',');

const serialDecimal = (bytes: Uint8Array): string => BigInt(`0x${hexOf(bytes) || '0'}`).toString();

const CONTEXT_VERSION_TAG = 0xa0;

const pemBlocks = (pem: string, label: string): Uint8Array<ArrayBuffer>[] =>
  Array.from(pem.matchAll(new RegExp(`-----BEGIN ${label}-----([^-]+)-----END ${label}-----`, 'g')), (match) =>
    fromBase64((match[1] ?? '').replace(/\s+/g, '')),
  );

const identityOf = async (certificate: Uint8Array<ArrayBuffer>): Promise<CertificateIdentity> => {
  const tbs = at(children(certificate, readDer(certificate, 0)), 0);
  const fields = children(certificate, tbs);
  const offset = at(fields, 0).tag === CONTEXT_VERSION_TAG ? 1 : 0;
  const serial = at(fields, offset);
  const issuer = at(fields, offset + 2);

  return {
    certificateBase64: toBase64(certificate),
    certificateSha256: await sha256Base64(certificate),
    issuerName: distinguishedName(certificate, issuer),
    serialNumber: serialDecimal(certificate.subarray(serial.start, serial.end)),
  };
};

export const loadSigningCertificate = async (pem: string): Promise<SigningCertificate> => {
  const [key] = pemBlocks(pem, 'PRIVATE KEY');
  const certificates = pemBlocks(pem, 'CERTIFICATE');
  if (!key || certificates.length === 0) throw new Error('El PEM debe traer la llave PKCS#8 y el certificado');

  const chain = await Promise.all(certificates.map(identityOf));
  return { ...at(chain, 0), privateKey: await importSigningKey(key), chain };
};
