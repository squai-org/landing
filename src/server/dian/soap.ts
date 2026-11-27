import { loadSigningCertificate, type SigningCertificate } from './certificate.ts';
import { sha256Base64, signRsaSha256Base64, toBase64 } from './crypto.ts';
import { canonicalize, element, withNamespaces, xmlDocument, type XmlElement } from './xml.ts';

const SOAP_NS = 'http://www.w3.org/2003/05/soap-envelope';
const WCF_NS = 'http://wcf.dian.colombia';
const WSA_NS = 'http://www.w3.org/2005/08/addressing';
const WSSE_NS = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd';
const WSU_NS = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd';
const DS_NS = 'http://www.w3.org/2000/09/xmldsig#';
const EXC_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const X509_TOKEN = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3';
const BASE64_ENCODING = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary';
const ACTION_BASE = 'http://wcf.dian.colombia/IWcfDianCustomerServices/';
const TIMESTAMP_TTL_MS = 60_000;

type DianMethod = 'SendTestSetAsync' | 'SendBillSync' | 'GetStatusZip' | 'GetStatus';

const inclusiveNamespaces = (prefixList: string) =>
  withNamespaces(element('ec:InclusiveNamespaces', { PrefixList: prefixList }), { ec: EXC_C14N });

const signedEnvelope = async (
  method: DianMethod,
  body: XmlElement,
  endpoint: string,
  certificate: SigningCertificate,
): Promise<string> => {
  const id = crypto.randomUUID();
  const created = new Date();
  const to = withNamespaces(element('wsa:To', { 'wsu:Id': `ID-${id}` }, endpoint), { wsu: WSU_NS });
  const digest = await sha256Base64(canonicalize(to, { soap: SOAP_NS, wcf: WCF_NS, wsa: WSA_NS, wsu: WSU_NS }));

  const signedInfo = element(
    'ds:SignedInfo',
    {},
    element('ds:CanonicalizationMethod', { Algorithm: EXC_C14N }, inclusiveNamespaces('wsa soap wcf')),
    element('ds:SignatureMethod', { Algorithm: RSA_SHA256 }),
    element(
      'ds:Reference',
      { URI: `#ID-${id}` },
      element('ds:Transforms', {}, element('ds:Transform', { Algorithm: EXC_C14N }, inclusiveNamespaces('soap wcf'))),
      element('ds:DigestMethod', { Algorithm: SHA256 }),
      element('ds:DigestValue', {}, digest),
    ),
  );
  const signatureValue = await signRsaSha256Base64(
    certificate.privateKey,
    canonicalize(signedInfo, { ds: DS_NS, soap: SOAP_NS, wcf: WCF_NS, wsa: WSA_NS }),
  );

  const security = withNamespaces(
    element(
      'wsse:Security',
      {},
      element(
        'wsu:Timestamp',
        { 'wsu:Id': `TS-${id}` },
        element('wsu:Created', {}, created.toISOString()),
        element('wsu:Expires', {}, new Date(created.getTime() + TIMESTAMP_TTL_MS).toISOString()),
      ),
      element(
        'wsse:BinarySecurityToken',
        { EncodingType: BASE64_ENCODING, ValueType: X509_TOKEN, 'wsu:Id': `X509-${id}` },
        certificate.certificateBase64,
      ),
      withNamespaces(
        element(
          'ds:Signature',
          { Id: `SIG-${id}` },
          signedInfo,
          element('ds:SignatureValue', {}, signatureValue),
          element(
            'ds:KeyInfo',
            { Id: `KI-${id}` },
            element(
              'wsse:SecurityTokenReference',
              { 'wsu:Id': `STR-${id}` },
              element('wsse:Reference', { URI: `#X509-${id}`, ValueType: X509_TOKEN }),
            ),
          ),
        ),
        { ds: DS_NS },
      ),
    ),
    { wsse: WSSE_NS, wsu: WSU_NS },
  );

  return xmlDocument(
    withNamespaces(
      element(
        'soap:Envelope',
        {},
        withNamespaces(
          element('soap:Header', {}, security, element('wsa:Action', {}, `${ACTION_BASE}${method}`), to),
          { wsa: WSA_NS },
        ),
        element('soap:Body', {}, body),
      ),
      { soap: SOAP_NS, wcf: WCF_NS },
    ),
  );
};

export type DianDocumentState = 'accepted' | 'rejected' | 'processing';

export interface DianDocumentStatus {
  state: DianDocumentState;
  statusCode: string;
  description: string;
  message: string;
  errors: string[];
  documentKey: string;
  applicationResponse: string;
}

export interface DianSubmission {
  trackId: string | null;
  errors: string[];
}

export class DianServiceError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DianServiceError';
    this.status = status;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decodeEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (entity, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return ENTITIES[code] ?? entity;
  });

const elementsByLocalName = (xml: string, localName: string): string[] =>
  Array.from(
    xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${localName}(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${localName}>)`, 'gi')),
    (match) => match[1] ?? '',
  );

const textOf = (xml: string, localName: string): string => decodeEntities(elementsByLocalName(xml, localName)[0] ?? '').trim();

const errorsIn = (xml: string): string[] =>
  elementsByLocalName(xml, 'string')
    .map((value) => decodeEntities(value).trim())
    .filter(Boolean);

const REJECTED_STATUS = 99;

const documentStatus = (xml: string): DianDocumentStatus => {
  const statusCode = textOf(xml, 'StatusCode');
  const errors = errorsIn(xml);
  const isValid = textOf(xml, 'IsValid').toLowerCase() === 'true';
  const rejected = Number(statusCode) === REJECTED_STATUS || errors.some((error) => /rechazo/i.test(error));
  return {
    state: isValid && statusCode !== '' && Number(statusCode) === 0 ? 'accepted' : rejected ? 'rejected' : 'processing',
    statusCode,
    description: textOf(xml, 'StatusDescription'),
    message: textOf(xml, 'StatusMessage'),
    errors,
    documentKey: textOf(xml, 'XmlDocumentKey'),
    applicationResponse: textOf(xml, 'XmlBase64Bytes'),
  };
};

const faultReason = (xml: string): string => textOf(xml, 'Text') || textOf(xml, 'faultstring');

export interface DianClientOptions {
  url: string;
  certificate: string;
}

export interface DianFile {
  fileName: string;
  content: Uint8Array;
}

export const createDianClient = ({ url, certificate }: DianClientOptions) => {
  let signingCertificate: Promise<SigningCertificate> | undefined;

  const call = async (method: DianMethod, body: XmlElement): Promise<string> => {
    signingCertificate ??= loadSigningCertificate(certificate);
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': `application/soap+xml; charset=utf-8; action="${ACTION_BASE}${method}"`,
        accept: 'application/soap+xml, text/xml',
      },
      body: await signedEnvelope(method, body, url, await signingCertificate),
    });
    const xml = await response.text();
    if (!response.ok || elementsByLocalName(xml, 'Fault').length > 0) {
      throw new DianServiceError(`DIAN ${method} respondio ${response.status}: ${faultReason(xml) || 'sin detalle'}`, response.status);
    }
    const result = elementsByLocalName(xml, `${method}Result`)[0];
    if (result === undefined) throw new DianServiceError(`DIAN ${method} respondio sin ${method}Result`, response.status);
    return result;
  };

  const fileBody = (method: DianMethod, file: DianFile, ...extra: XmlElement[]) =>
    element(
      `wcf:${method}`,
      {},
      element('wcf:fileName', {}, file.fileName),
      element('wcf:contentFile', {}, toBase64(file.content)),
      ...extra,
    );

  const trackIdBody = (method: DianMethod, trackId: string) =>
    element(`wcf:${method}`, {}, element('wcf:trackId', {}, trackId));

  return {
    async sendTestSetAsync(file: DianFile & { testSetId: string }): Promise<DianSubmission> {
      const result = await call(
        'SendTestSetAsync',
        fileBody('SendTestSetAsync', file, element('wcf:testSetId', {}, file.testSetId)),
      );
      return {
        trackId: textOf(result, 'ZipKey') || null,
        errors: elementsByLocalName(result, 'processedMessage').map((value) => decodeEntities(value).trim()).filter(Boolean),
      };
    },

    async sendBillSync(file: DianFile): Promise<DianDocumentStatus> {
      return documentStatus(await call('SendBillSync', fileBody('SendBillSync', file)));
    },

    async getStatusZip(trackId: string): Promise<DianDocumentStatus[]> {
      const result = await call('GetStatusZip', trackIdBody('GetStatusZip', trackId));
      return elementsByLocalName(result, 'DianResponse').map(documentStatus);
    },

    async getStatus(trackId: string): Promise<DianDocumentStatus> {
      return documentStatus(await call('GetStatus', trackIdBody('GetStatus', trackId)));
    },
  };
};

export type DianClient = ReturnType<typeof createDianClient>;
