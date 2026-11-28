import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/server/index';
import { invoicePolling } from '../../src/config/dian';
import { computeDocumentKey, nitCheckDigit } from '../../src/server/dian';
import { APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, TEST_IDENTITY_KEY, TEST_SECRET_KEY } from '../fixtures/bold';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';
import { loggedText } from '../fixtures/events';

const ORDER_ID = 'SQUAI-ONE-TEST';
const BUYER_NAME = 'Ana Maria Rios';
const BUYER_EMAIL = 'ana@empresa.co';

const bindings = {
  ...env,
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  DIAN_SOFTWARE_PIN: 'pin-secreto-75315',
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_CONFIG: JSON.stringify({
    url: 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc',
    softwareId: 'software-de-prueba',
    testSetId: '11111111-2222-3333-4444-555555555555',
    issuerAddress: 'Calle Falsa 123',
    resolution: {
      number: '18760000001',
      prefix: 'SETP',
      from: 990000000,
      to: 995000000,
      validFrom: '2019-01-19',
      validTo: '2030-01-19',
      technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
    },
  }),
};

const WCF_NS = 'http://wcf.dian.colombia';
const envelope = (method: string, inner: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response></s:Body></s:Envelope>`;
const accepted =
  '<b:DianResponse><b:ErrorMessage/><b:IsValid>true</b:IsValid><b:StatusCode>00</b:StatusCode><b:StatusDescription>Procesado Correctamente.</b:StatusDescription><b:XmlBase64Bytes>PD94bWwg</b:XmlBase64Bytes><b:XmlDocumentKey>cufe</b:XmlDocumentKey></b:DianResponse>';

const unzip = async (zip: Uint8Array) => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const dataStart = 30 + view.getUint16(26, true);
  const compressed = zip.subarray(dataStart, dataStart + view.getUint32(18, true));
  return new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
};

const captureInvoiceXml = () => {
  const sent: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://api.brevo.com')) return new Response('{}', { status: 201 });
    if (!url.startsWith('https://vpfe')) throw new Error(`Peticion inesperada: ${url}`);
    const body = String(init?.body);
    const content = /<wcf:contentFile>([^<]+)<\/wcf:contentFile>/.exec(body)?.[1];
    if (content) {
      sent.push(content);
      return new Response(envelope('SendTestSetAsync', '<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key</b:ZipKey>'));
    }
    return new Response(envelope('GetStatusZip', accepted));
  });
  return async () => {
    const [content] = sent;
    if (!content) throw new Error('No se envio ninguna factura a la DIAN');
    return unzip(Uint8Array.from(atob(content), (char) => char.charCodeAt(0)));
  };
};

const seedOrder = async (buyer: { type: string; number: string; company?: string } | null) => {
  const customer = await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES (?, ?, '+57', '3205551234', '+573205551234') RETURNING id`
  )
    .bind(BUYER_EMAIL, BUYER_NAME)
    .first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax,
       buyer_document_type, buyer_document_number, buyer_company_name)
     VALUES (?, ?, 'squai-one', 399000, 'COP', 'vat-19', ?, ?, ?)`
  )
    .bind(ORDER_ID, customer?.id, buyer?.type ?? null, buyer?.number ?? null, buyer?.company ?? null)
    .run();
};

const invoiceFor = async (buyer: Parameters<typeof seedOrder>[0]) => {
  await seedOrder(buyer);
  const invoiceXml = captureInvoiceXml();
  const ctx = createExecutionContext();
  await app.request(
    'https://squai.io/api/checkout/webhook',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bold-signature': APPROVED_SALE_SIGNATURE },
      body: APPROVED_SALE_BODY,
    },
    bindings,
    ctx
  );
  await waitOnExecutionContext(ctx);
  return invoiceXml();
};

const section = (xml: string, tag: string) => {
  const match = new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`).exec(xml);
  if (!match) throw new Error(`Sin <${tag}> en la factura`);
  return match[0];
};

const headerTaxTotal = (xml: string) => section(xml.slice(xml.indexOf('<cac:PaymentMeans>')), 'cac:TaxTotal');

const pollingDefaults = { ...invoicePolling };
beforeAll(() => {
  invoicePolling.intervalMs = 0;
});
afterAll(() => {
  Object.assign(invoicePolling, pollingDefaults);
});

beforeEach(async () => {
  for (const table of ['electronic_documents', 'document_sequences', 'email_messages', 'bold_transactions', 'orders', 'customers']) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }
});

afterEach(() => vi.restoreAllMocks());

describe('digito de verificacion del NIT', () => {
  it.each([
    ['902071792', '0'],
    ['800197268', '4'],
    ['900373076', '4'],
    ['860069804', '2'],
    ['890903938', '8'],
  ])('el NIT %s tiene DV %s', (nit, dv) => {
    expect(nitCheckDigit(nit)).toBe(dv);
  });
});

describe('factura segun el comprador de la orden', () => {
  it('sin comprador identificado sale a consumidor final con IVA 19 %', async () => {
    const xml = await invoiceFor(null);
    const customer = section(xml, 'cac:AccountingCustomerParty');

    expect(customer).toContain('schemeName="13">222222222222</cbc:CompanyID>');
    expect(customer).toContain('<cbc:RegistrationName>consumidor final</cbc:RegistrationName>');
    expect(headerTaxTotal(xml)).toContain('<cbc:Percent>19.00</cbc:Percent>');
  });

  it('con cedula sale a nombre del comprador con IVA 19 % incluido', async () => {
    const xml = await invoiceFor({ type: 'cc', number: '1020304050' });
    const customer = section(xml, 'cac:AccountingCustomerParty');
    const tax = headerTaxTotal(xml);

    expect(customer).toContain('<cbc:AdditionalAccountID>2</cbc:AdditionalAccountID>');
    expect(customer).toContain('schemeName="13">1020304050</cbc:CompanyID>');
    expect(customer).toContain(`<cbc:RegistrationName>${BUYER_NAME}</cbc:RegistrationName>`);
    expect(customer).toContain(`<cbc:ElectronicMail>${BUYER_EMAIL}</cbc:ElectronicMail>`);
    expect(customer).not.toContain('222222222222');
    expect(tax).toContain('<cbc:TaxAmount currencyID="COP">63705.88</cbc:TaxAmount>');
    expect(tax).toContain('<cbc:Percent>19.00</cbc:Percent>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>');
    expect(xml).toContain('DocAdq: 1020304050');
  });

  it('con NIT sale a la razon social, con el NIT y su DV calculado', async () => {
    const xml = await invoiceFor({ type: 'nit', number: '900373076', company: 'Empresa de Prueba S.A.S.' });
    const customer = section(xml, 'cac:AccountingCustomerParty');

    expect(customer).toContain('<cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>');
    expect(customer).toContain('<cbc:RegistrationName>Empresa de Prueba S.A.S.</cbc:RegistrationName>');
    expect(customer).toContain('schemeID="4" schemeName="31">900373076</cbc:CompanyID>');
    expect(customer).not.toContain(BUYER_NAME);
    expect(headerTaxTotal(xml)).toContain('<cbc:Percent>19.00</cbc:Percent>');
  });

  it.each([
    ['passport', 'AB123456', '41'],
    ['foreign_id', 'X998877', '42'],
    ['foreign_nit', 'US123456789', '50'],
  ])('con %s sale exenta, sin IVA y al mismo precio', async (type, number, schemeName) => {
    const xml = await invoiceFor({ type, number });
    const customer = section(xml, 'cac:AccountingCustomerParty');
    const tax = headerTaxTotal(xml);

    expect(customer).toContain(`schemeName="${schemeName}">${number}</cbc:CompanyID>`);
    expect(tax).toContain('<cbc:TaxAmount currencyID="COP">0.00</cbc:TaxAmount>');
    expect(tax).toContain('<cbc:TaxableAmount currencyID="COP">399000.00</cbc:TaxableAmount>');
    expect(tax).toContain('<cbc:Percent>0.00</cbc:Percent>');
    expect(section(xml, 'cac:LegalMonetaryTotal')).toBe(
      '<cac:LegalMonetaryTotal>' +
        '<cbc:LineExtensionAmount currencyID="COP">399000.00</cbc:LineExtensionAmount>' +
        '<cbc:TaxExclusiveAmount currencyID="COP">399000.00</cbc:TaxExclusiveAmount>' +
        '<cbc:TaxInclusiveAmount currencyID="COP">399000.00</cbc:TaxInclusiveAmount>' +
        '<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>' +
        '</cac:LegalMonetaryTotal>'
    );
    expect(xml).toContain('ValIva: 0.00');

    const value = (tag: string) => new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`).exec(xml)?.[1] ?? '';
    const cufe = await computeDocumentKey({
      number: value('cbc:ID'),
      issueDate: value('cbc:IssueDate'),
      issueTime: value('cbc:IssueTime'),
      lineExtensionAmount: '399000.00',
      taxAmounts: { iva: '0.00', inc: '0.00', ica: '0.00' },
      payableAmount: '399000.00',
      issuerNit: '902071792',
      buyerId: number,
      secret: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
      profileExecutionId: '2',
    });
    expect(value('cbc:UUID')).toBe(cufe);
  });
});

describe('errores de la DIAN con el documento del comprador', () => {
  const BUYER_CC = '1020304050';
  const echo = `Regla: FAK24, Rechazo: el adquiriente ${BUYER_CC} no coincide con NumAdq ${BUYER_CC}`;

  const rejectEchoingBuyer = (where: 'status' | 'fault') =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith('https://api.brevo.com')) return new Response('{}', { status: 201 });
      if (/<wcf:contentFile>/.test(String(init?.body))) {
        if (where === 'fault') {
          return new Response(
            `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Reason><s:Text>${echo}</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`,
            { status: 500 },
          );
        }
        return new Response(envelope('SendTestSetAsync', '<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key</b:ZipKey>'));
      }
      return new Response(
        envelope(
          'GetStatusZip',
          `<b:DianResponse><b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays"><c:string>${echo}</c:string></b:ErrorMessage><b:IsValid>false</b:IsValid><b:StatusCode>99</b:StatusCode><b:StatusDescription>Documento con errores en campos mandatorios.</b:StatusDescription></b:DianResponse>`,
        ),
      );
    });

  it.each(['status', 'fault'] as const)('un error de la DIAN (%s) nunca deja la cedula del comprador en logs ni en la base', async (where) => {
    await seedOrder({ type: 'cc', number: BUYER_CC });
    rejectEchoingBuyer(where);
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level));
    const ctx = createExecutionContext();

    await app.request(
      'https://squai.io/api/checkout/webhook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bold-signature': APPROVED_SALE_SIGNATURE },
        body: APPROVED_SALE_BODY,
      },
      bindings,
      ctx
    );
    await waitOnExecutionContext(ctx);

    const stored = await env.DB.prepare('SELECT errors FROM electronic_documents WHERE order_id = ?').bind(ORDER_ID).first<{ errors: string }>();
    const logged = loggedText(spies);
    expect(stored?.errors).toContain('FAK24');
    expect(logged).toContain('FAK24');
    expect(stored?.errors).not.toContain(BUYER_CC);
    expect(logged).not.toContain(BUYER_CC);
  });
});
