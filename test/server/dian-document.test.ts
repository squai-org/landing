import { describe, expect, it } from 'vitest';
import {
  buildElectronicDocument,
  computeDocumentKey,
  type DianCredentials,
  type InvoiceInput,
} from '../../src/server/dian';
import {
  TEST_CA_CERTIFICATE_ISSUER,
  TEST_CA_CERTIFICATE_PEM,
  TEST_CA_CERTIFICATE_SERIAL,
  TEST_CA_CERTIFICATE_SHA256,
  TEST_CERTIFICATE_ISSUER,
  TEST_CERTIFICATE_PEM,
  TEST_CERTIFICATE_SERIAL,
  TEST_CERTIFICATE_SHA256,
} from '../fixtures/dian-certificate';
import { between, verifyEnvelopedSignature } from '../fixtures/dian-signature';

const credentials: DianCredentials = {
  certificate: TEST_CERTIFICATE_PEM,
  softwareId: '5f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  softwarePin: '12345',
};

const invoice: InvoiceInput = {
  environment: 'test',
  consecutive: 990000001,
  issuedAt: new Date('2026-11-27T15:15:30Z'),
  fileSequence: 11,
  resolution: {
    number: '18760000001',
    prefix: 'SETP',
    from: 990000000,
    to: 995000000,
    validFrom: '2019-01-19',
    validTo: '2030-01-19',
    technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
  },
  issuer: {
    name: 'EMISOR DE PRUEBA S.A.S.',
    nit: '902071792',
    dv: '0',
    taxLevelCode: 'R-99-PN',
    address: {
      line: 'Calle Falsa 123',
      cityCode: '17001',
      cityName: 'Manizales',
      departmentCode: '17',
      departmentName: 'Caldas',
      countryCode: 'CO',
      countryName: 'Colombia',
    },
  },
  item: { code: 'squai-one', description: 'Programa de prueba' },
  total: 399000,
  paymentMeansCode: '48',
};

describe('factura de consumidor final', () => {
  it('calcula el CUFE con los valores de la factura y la clave tecnica', async () => {
    const document = await buildElectronicDocument(invoice, credentials);

    expect(document.number).toBe('SETP990000001');
    expect(document.issueDate).toBe('2026-11-27');
    expect(document.cufe).toBe(
      'ac60003ef05cdb88d41d342e96b81490e11836578821ef239a6b9464f87e0d4c768e0c1ee60e9078831a8d5d6d922a63',
    );
  });

  it('calcula el SoftwareSecurityCode con el SHA-384 de Software ID, PIN y numero', async () => {
    const document = await buildElectronicDocument(invoice, credentials);

    expect(document.softwareSecurityCode).toBe(
      '98af74c95f0efad282cd116c5a4eedd9d4f1cea1e6d93434365a3aeb0254c14f67f6b6c80e4df865d54ff3eec322689d',
    );
    expect(between(document.xml, '<sts:SoftwareSecurityCode', '</sts:SoftwareSecurityCode>')).toContain(
      `>${document.softwareSecurityCode}<`,
    );
  });

  it('firma con XAdES-EPES verificable con la llave publica del certificado', async () => {
    const { xml } = await buildElectronicDocument(invoice, credentials);
    const signature = await verifyEnvelopedSignature(xml, 'Invoice');

    expect(signature.rootNamespaces).toMatch(/^xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac=/);
    expect(signature.body).not.toContain('/>');
    expect(signature.digestValues).toEqual(signature.expectedDigests);
    expect(signature.signatureValid).toBe(true);
    expect(signature.signedProperties).toContain(`<ds:X509IssuerName>${TEST_CERTIFICATE_ISSUER}</ds:X509IssuerName>`);
    expect(signature.signedProperties).toContain(`<ds:X509SerialNumber>${TEST_CERTIFICATE_SERIAL}</ds:X509SerialNumber>`);
    expect(signature.signedProperties).toContain(`<ds:DigestValue>${TEST_CERTIFICATE_SHA256}</ds:DigestValue>`);
    expect(signature.signedProperties).toContain('<xades:SigningTime>2026-11-27T10:15:30-05:00</xades:SigningTime>');
  });

  it('incluye toda la cadena de certificacion en X509Data y SigningCertificate', async () => {
    const { xml } = await buildElectronicDocument(invoice, {
      ...credentials,
      certificate: `${TEST_CERTIFICATE_PEM}\n${TEST_CA_CERTIFICATE_PEM}`,
    });
    const signature = await verifyEnvelopedSignature(xml, 'Invoice');
    const pemBody = (pem: string) => pem.replace(/-----[A-Z ]+-----|\s/g, '');
    const leafBody = pemBody(TEST_CERTIFICATE_PEM.slice(TEST_CERTIFICATE_PEM.indexOf('-----BEGIN CERTIFICATE-----')));
    const certificates = [...between(xml, '<ds:X509Data>', '</ds:X509Data>').matchAll(/<ds:X509Certificate>([^<]+)</g)].map(
      (match) => match[1],
    );
    const serials = [...signature.signedProperties.matchAll(/<ds:X509SerialNumber>([^<]+)</g)].map((match) => match[1]);
    const issuers = [...signature.signedProperties.matchAll(/<ds:X509IssuerName>([^<]+)</g)].map((match) => match[1]);

    expect(signature.digestValues).toEqual(signature.expectedDigests);
    expect(signature.signatureValid).toBe(true);
    expect(certificates).toEqual([leafBody, pemBody(TEST_CA_CERTIFICATE_PEM)]);
    expect(serials).toEqual([TEST_CERTIFICATE_SERIAL, TEST_CA_CERTIFICATE_SERIAL]);
    expect(issuers).toEqual([TEST_CERTIFICATE_ISSUER, TEST_CA_CERTIFICATE_ISSUER]);
    expect(signature.signedProperties).toContain(`<ds:DigestValue>${TEST_CA_CERTIFICATE_SHA256}</ds:DigestValue>`);
  });

  it('trae los elementos obligatorios de consumidor final con IVA 19 % discriminado', async () => {
    const { xml, cufe } = await buildElectronicDocument(invoice, credentials);
    const customer = between(xml, '<cac:AccountingCustomerParty>', '</cac:AccountingCustomerParty>');
    const supplier = between(xml, '<cac:AccountingSupplierParty>', '</cac:AccountingSupplierParty>');
    const taxTotal = between(xml, '<cac:TaxTotal>', '</cac:TaxTotal>');
    const totals = between(xml, '<cac:LegalMonetaryTotal>', '</cac:LegalMonetaryTotal>');

    expect(xml).toContain('<cbc:ProfileExecutionID>2</cbc:ProfileExecutionID>');
    expect(xml).toContain(`<cbc:UUID schemeID="2" schemeName="CUFE-SHA384">${cufe}</cbc:UUID>`);
    expect(xml).toContain('<cbc:IssueDate>2026-11-27</cbc:IssueDate><cbc:IssueTime>10:15:30-05:00</cbc:IssueTime>');
    expect(customer).toContain('<cbc:ID schemeName="13">222222222222</cbc:ID>');
    expect(customer).toContain('<cbc:TaxLevelCode>R-99-PN</cbc:TaxLevelCode>');
    expect(supplier).toMatch(/<cbc:CompanyID [^>]*schemeID="0" schemeName="31">902071792<\/cbc:CompanyID>/);
    expect(supplier).toContain('<cbc:Line>Calle Falsa 123</cbc:Line>');
    expect(taxTotal).toContain('<cbc:TaxAmount currencyID="COP">63705.88</cbc:TaxAmount>');
    expect(taxTotal).toContain('<cbc:TaxableAmount currencyID="COP">335294.12</cbc:TaxableAmount>');
    expect(taxTotal).toContain('<cbc:Percent>19.00</cbc:Percent>');
    expect(totals).toContain('<cbc:LineExtensionAmount currencyID="COP">335294.12</cbc:LineExtensionAmount>');
    expect(totals).toContain('<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>');
  });

  it('usa el ambiente de produccion en ProfileExecutionID y UUID@schemeID', async () => {
    const { xml } = await buildElectronicDocument({ ...invoice, environment: 'production' }, credentials);

    expect(xml).toContain('<cbc:ProfileExecutionID>1</cbc:ProfileExecutionID>');
    expect(xml).toMatch(/<cbc:UUID schemeID="1" schemeName="CUFE-SHA384">/);
  });

  it('rechaza un consecutivo fuera del rango de la resolucion', async () => {
    await expect(buildElectronicDocument({ ...invoice, consecutive: 995000001 }, credentials)).rejects.toThrow();
  });

  it('empaqueta el XML firmado en un ZIP que se puede descomprimir', async () => {
    const document = await buildElectronicDocument(invoice, credentials);
    const view = new DataView(document.zip.buffer, document.zip.byteOffset, document.zip.byteLength);
    const nameLength = view.getUint16(26, true);
    const compressedSize = view.getUint32(18, true);
    const dataStart = 30 + nameLength;
    const name = new TextDecoder().decode(document.zip.subarray(30, dataStart));
    const inflated = await new Response(
      new Blob([document.zip.subarray(dataStart, dataStart + compressedSize)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw')),
    ).text();

    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(document.xmlFileName).toBe('fv0902071792000260000000b.xml');
    expect(document.zipFileName).toBe('z0902071792000260000000b.zip');
    expect(name).toBe(document.xmlFileName);
    expect(inflated).toBe(document.xml);
  });
});

describe('clave del documento electronico', () => {
  it('reproduce el CUFE del ejemplo de calculo del Anexo Tecnico 1.9', async () => {
    const cufe = await computeDocumentKey({
      number: '323200000129',
      issueDate: '2019-01-16',
      issueTime: '10:53:10-05:00',
      lineExtensionAmount: '1500000.00',
      taxAmounts: { iva: '285000.00', inc: '0.00', ica: '0.00' },
      payableAmount: '1785000.00',
      issuerNit: '700085371',
      buyerId: '800199436',
      secret: '693ff6f2a553c3646a063436fd4dd9ded0311471',
      profileExecutionId: '1',
    });

    expect(cufe).toBe(
      '8bb918b19ba22a694f1da11c643b5e9de39adf60311cf179179e9b33381030bcd4c3c3f156c506ed5908f9276f5bd9b4',
    );
  });
});
