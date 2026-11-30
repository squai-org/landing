import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDianClient, DianServiceError } from '../../src/server/dian';
import { TEST_CERTIFICATE_PEM, TEST_PUBLIC_KEY_PEM } from '../fixtures/dian-certificate';

const ENDPOINT = 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc';
const SOAP_NS = 'http://www.w3.org/2003/05/soap-envelope';
const WCF_NS = 'http://wcf.dian.colombia';
const WSA_NS = 'http://www.w3.org/2005/08/addressing';
const WSU_NS = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd';
const DS_NS = 'http://www.w3.org/2000/09/xmldsig#';
const EXC_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';

interface CapturedRequest {
  url: string;
  contentType: string;
  body: string;
}

const respondWith = (responseBody: string, status = 200) => {
  const requests: CapturedRequest[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers);
    requests.push({ url: String(input), contentType: headers.get('content-type') ?? '', body: String(init?.body) });
    return new Response(responseBody, { status, headers: { 'content-type': 'application/soap+xml; charset=utf-8' } });
  });
  return requests;
};

const respondInOrder = (...responseBodies: string[]) => {
  const requests: CapturedRequest[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    requests.push({ url: String(input), contentType: new Headers(init?.headers).get('content-type') ?? '', body: String(init?.body) });
    return new Response(responseBodies[requests.length - 1] ?? '', { status: 200 });
  });
  return requests;
};

const envelope = (body: string) =>
  `<s:Envelope xmlns:s="${SOAP_NS}" xmlns:a="${WSA_NS}" xmlns:u="${WSU_NS}"><s:Header><a:Action s:mustUnderstand="1">http://wcf.dian.colombia/IWcfDianCustomerServices/Response</a:Action></s:Header><s:Body>${body}</s:Body></s:Envelope>`;

const sendTestSetResponse = (inner: string) =>
  envelope(
    `<SendTestSetAsyncResponse xmlns="${WCF_NS}"><SendTestSetAsyncResult xmlns:b="http://schemas.datacontract.org/2004/07/UploadDocumentResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</SendTestSetAsyncResult></SendTestSetAsyncResponse>`,
  );

const dianResponse = ({
  isValid,
  statusCode,
  description,
  message = '',
  errors = [],
  documentKey = 'cufe-1',
}: {
  isValid: boolean;
  statusCode: string;
  description: string;
  message?: string;
  errors?: string[];
  documentKey?: string;
}) =>
  `<b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays">${errors.map((error) => `<c:string>${error}</c:string>`).join('')}</b:ErrorMessage><b:IsValid>${isValid}</b:IsValid><b:StatusCode>${statusCode}</b:StatusCode><b:StatusDescription>${description}</b:StatusDescription>${message ? `<b:StatusMessage>${message}</b:StatusMessage>` : '<b:StatusMessage i:nil="true"/>'}<b:XmlBase64Bytes>PD94bWwg</b:XmlBase64Bytes><b:XmlBytes i:nil="true"/><b:XmlDocumentKey>${documentKey}</b:XmlDocumentKey><b:XmlFileName>invoice-1-firmado-SHA256</b:XmlFileName>`;

const resultEnvelope = (method: string, inner: string) =>
  envelope(
    `<${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response>`,
  );

const attribute = (xml: string, tag: string, name: string): string => {
  const match = new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`).exec(xml);
  if (!match?.[1]) throw new Error(`No se encontro ${tag}@${name}`);
  return match[1];
};

const text = (xml: string, tag: string): string => {
  const match = new RegExp(`<${tag}\\b[^>]*>([^<]*)</${tag}>`).exec(xml);
  if (match?.[1] === undefined) throw new Error(`No se encontro ${tag}`);
  return match[1];
};

const publicKey = () => {
  const base64 = TEST_PUBLIC_KEY_PEM.replace(/-----[^-]+-----|\s+/g, '');
  return crypto.subtle.importKey(
    'spki',
    Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
};

const sha256Base64 = async (value: string) =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))));

const client = () => createDianClient({ url: ENDPOINT, certificate: TEST_CERTIFICATE_PEM });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cliente SOAP de la DIAN', () => {
  it('envia SendTestSetAsync con el ZIP en base64, el nombre y el TestSetId bajo WS-Security firmado', async () => {
    const requests = respondWith(sendTestSetResponse('<b:ErrorMessageList i:nil="true"/><b:ZipKey>358f9538-1f80-4ed5-a3f6-aaa1ef36bebd</b:ZipKey>'));

    await client().sendTestSetAsync({
      fileName: 'z0902071792000260000001.zip',
      content: new Uint8Array([80, 75, 3, 4, 255]),
      testSetId: '11111111-2222-3333-4444-555555555555',
    });

    expect(requests).toHaveLength(1);
    const [request] = requests;
    if (!request) throw new Error('sin peticion');
    expect(request.url).toBe(ENDPOINT);
    expect(request.contentType).toContain('application/soap+xml');
    expect(request.contentType).toContain('action="http://wcf.dian.colombia/IWcfDianCustomerServices/SendTestSetAsync"');
    expect(request.body).toContain(
      '<wcf:SendTestSetAsync><wcf:fileName>z0902071792000260000001.zip</wcf:fileName><wcf:contentFile>UEsDBP8=</wcf:contentFile><wcf:testSetId>11111111-2222-3333-4444-555555555555</wcf:testSetId></wcf:SendTestSetAsync>',
    );
    expect(text(request.body, 'wsa:Action')).toBe('http://wcf.dian.colombia/IWcfDianCustomerServices/SendTestSetAsync');
    expect(text(request.body, 'wsse:BinarySecurityToken')).toBe(
      TEST_CERTIFICATE_PEM.split('-----BEGIN CERTIFICATE-----')[1]?.split('-----END CERTIFICATE-----')[0]?.replace(/\s+/g, ''),
    );

    const toId = attribute(request.body, 'wsa:To', 'wsu:Id');
    expect(attribute(request.body, 'wsse:Reference', 'URI')).toBe(`#${attribute(request.body, 'wsse:BinarySecurityToken', 'wsu:Id')}`);
    const canonicalTo = `<wsa:To xmlns:soap="${SOAP_NS}" xmlns:wcf="${WCF_NS}" xmlns:wsa="${WSA_NS}" xmlns:wsu="${WSU_NS}" wsu:Id="${toId}">${ENDPOINT}</wsa:To>`;
    const digest = text(request.body, 'ds:DigestValue');
    expect(digest).toBe(await sha256Base64(canonicalTo));

    const canonicalSignedInfo = `<ds:SignedInfo xmlns:ds="${DS_NS}" xmlns:soap="${SOAP_NS}" xmlns:wcf="${WCF_NS}" xmlns:wsa="${WSA_NS}"><ds:CanonicalizationMethod Algorithm="${EXC_C14N}"><ec:InclusiveNamespaces xmlns:ec="${EXC_C14N}" PrefixList="wsa soap wcf"></ec:InclusiveNamespaces></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod><ds:Reference URI="#${toId}"><ds:Transforms><ds:Transform Algorithm="${EXC_C14N}"><ec:InclusiveNamespaces xmlns:ec="${EXC_C14N}" PrefixList="soap wcf"></ec:InclusiveNamespaces></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;
    const signature = Uint8Array.from(atob(text(request.body, 'ds:SignatureValue')), (char) => char.charCodeAt(0));
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      await publicKey(),
      signature,
      new TextEncoder().encode(canonicalSignedInfo),
    );
    expect(verified).toBe(true);

    const created = Date.parse(text(request.body, 'wsu:Created'));
    expect(Date.parse(text(request.body, 'wsu:Expires')) - created).toBe(60_000);
  });
  it('devuelve el ZipKey de SendTestSetAsync como trackId', async () => {
    respondWith(sendTestSetResponse('<b:ErrorMessageList i:nil="true"/><b:ZipKey>358f9538-1f80-4ed5-a3f6-aaa1ef36bebd</b:ZipKey>'));

    const submission = await client().sendTestSetAsync({ fileName: 'z.zip', content: new Uint8Array([1]), testSetId: 'set' });

    expect(submission).toEqual({ trackId: '358f9538-1f80-4ed5-a3f6-aaa1ef36bebd', errors: [] });
  });

  it('devuelve los errores de recepcion de SendTestSetAsync sin trackId', async () => {
    respondWith(
      sendTestSetResponse(
        '<b:ErrorMessageList><c:XmlParamsResponseTrackId xmlns:c="x"><c:processedMessage>El NIT &amp; el certificado no coinciden</c:processedMessage><c:xmlFileName>fv1</c:xmlFileName></c:XmlParamsResponseTrackId></b:ErrorMessageList><b:zipKey i:nil="true"/>',
      ),
    );

    const submission = await client().sendTestSetAsync({ fileName: 'z.zip', content: new Uint8Array([1]), testSetId: 'set' });

    expect(submission).toEqual({ trackId: null, errors: ['El NIT & el certificado no coinciden'] });
  });

  it('interpreta GetStatusZip valido, rechazado y en proceso', async () => {
    const requests = respondInOrder(
      resultEnvelope(
        'GetStatusZip',
        `<b:DianResponse>${dianResponse({
          isValid: true,
          statusCode: '00',
          description: 'Procesado Correctamente.',
          message: 'La Factura electrónica SETP-990000001, ha sido autorizada.',
          errors: ['Regla: FAJ40, Notificación: El contenido de este elemento no corresponde a un contenido valido'],
        })}</b:DianResponse>`,
      ),
      resultEnvelope(
        'GetStatusZip',
        `<b:DianResponse>${dianResponse({
          isValid: false,
          statusCode: '99',
          description: 'Validación contiene errores en campos mandatorios.',
          errors: ['Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.'],
        })}</b:DianResponse>`,
      ),
      resultEnvelope(
        'GetStatusZip',
        `<b:DianResponse>${dianResponse({ isValid: false, statusCode: '', description: 'Batch en proceso de validación.' })}</b:DianResponse>`,
      ),
    );
    const dian = client();

    const [accepted] = await dian.getStatusZip('zip-key');
    const [rejected] = await dian.getStatusZip('zip-key');
    const [processing] = await dian.getStatusZip('zip-key');

    expect(requests[0]?.body).toContain('<wcf:GetStatusZip><wcf:trackId>zip-key</wcf:trackId></wcf:GetStatusZip>');
    expect(requests[0]?.contentType).toContain('IWcfDianCustomerServices/GetStatusZip"');
    expect(accepted).toMatchObject({
      state: 'accepted',
      statusCode: '00',
      message: 'La Factura electrónica SETP-990000001, ha sido autorizada.',
      documentKey: 'cufe-1',
      applicationResponse: 'PD94bWwg',
    });
    expect(accepted?.errors).toHaveLength(1);
    expect(rejected).toMatchObject({
      state: 'rejected',
      statusCode: '99',
      errors: ['Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.'],
    });
    expect(processing).toMatchObject({ state: 'processing', description: 'Batch en proceso de validación.', errors: [] });
  });

  it('consulta GetStatus por CUFE', async () => {
    const requests = respondWith(
      resultEnvelope('GetStatus', dianResponse({ isValid: true, statusCode: '0', description: '', message: 'Procesado Correctamente.', documentKey: 'cufe-9' })),
    );

    const status = await client().getStatus('cufe-9');

    expect(requests[0]?.body).toContain('<wcf:GetStatus><wcf:trackId>cufe-9</wcf:trackId></wcf:GetStatus>');
    expect(status).toMatchObject({ state: 'accepted', documentKey: 'cufe-9', message: 'Procesado Correctamente.' });
  });

  it('trata como en proceso un documento que la DIAN aun no registra', async () => {
    respondWith(resultEnvelope('GetStatus', dianResponse({ isValid: false, statusCode: '90', description: 'TrackId no encontrado' })));

    expect(await client().getStatus('cufe-9')).toMatchObject({ state: 'processing', statusCode: '90' });
  });

  it('envia SendBillSync sin TestSetId e interpreta el rechazo', async () => {
    const requests = respondWith(
      resultEnvelope(
        'SendBillSync',
        dianResponse({
          isValid: false,
          statusCode: '99',
          description: 'Validación contiene errores en campos mandatorios.',
          errors: ['Regla: AC38b Documento fue enviado para el ambiente errado (producción o pruebas)'],
        }),
      ),
    );

    const status = await client().sendBillSync({ fileName: 'z.zip', content: new Uint8Array([1, 2]) });

    expect(requests[0]?.body).toContain(
      '<wcf:SendBillSync><wcf:fileName>z.zip</wcf:fileName><wcf:contentFile>AQI=</wcf:contentFile></wcf:SendBillSync>',
    );
    expect(requests[0]?.contentType).toContain('IWcfDianCustomerServices/SendBillSync"');
    expect(status).toMatchObject({ state: 'rejected', errors: ['Regla: AC38b Documento fue enviado para el ambiente errado (producción o pruebas)'] });
  });

  it('falla con DianServiceError cuando la DIAN responde un SOAP Fault', async () => {
    respondWith(
      envelope('<s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="en">An error occurred when verifying security for the message.</s:Text></s:Reason></s:Fault>'),
      500,
    );

    const failure = client().getStatus('cufe-9');

    await expect(failure).rejects.toBeInstanceOf(DianServiceError);
    await expect(failure).rejects.toMatchObject({ status: 500, message: expect.stringContaining('verifying security') });
  });
});
