import { describe, expect, it } from 'vitest';
import {
  buildCreditNote,
  buildDebitNote,
  computeDocumentKey,
  type DianCredentials,
  type NoteInput,
} from '../../src/server/dian';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';
import { between, sha384Hex, verifyEnvelopedSignature } from '../fixtures/dian-signature';

const credentials: DianCredentials = {
  certificate: TEST_CERTIFICATE_PEM,
  softwareId: '5f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  softwarePin: '12345',
};

const INVOICE_CUFE =
  'ac60003ef05cdb88d41d342e96b81490e11836578821ef239a6b9464f87e0d4c768e0c1ee60e9078831a8d5d6d922a63';

const note: NoteInput = {
  environment: 'test',
  prefix: 'NC',
  consecutive: 1,
  issuedAt: new Date('2026-11-28T15:15:30Z'),
  fileSequence: 3,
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
  invoice: { number: 'SETP990000001', cufe: INVOICE_CUFE, issueDate: '2026-11-27' },
  description: 'Anulacion de la factura por reverso del pago en la pasarela',
};

const expectedCude = (number: string) =>
  sha384Hex(
    `${number}2026-11-2810:15:30-05:00335294.120163705.88040.00030.00399000.00902071792222222222222123452`,
  );

describe('nota credito que anula una factura', () => {
  it('referencia el numero, el CUFE y la fecha de la factura anulada', async () => {
    const { xml } = await buildCreditNote(note, credentials);
    const reference = between(xml, '<cac:BillingReference>', '</cac:BillingReference>');
    const discrepancy = between(xml, '<cac:DiscrepancyResponse>', '</cac:DiscrepancyResponse>');

    expect(reference).toContain('<cbc:ID>SETP990000001</cbc:ID>');
    expect(reference).toContain(`<cbc:UUID schemeName="CUFE-SHA384">${INVOICE_CUFE}</cbc:UUID>`);
    expect(reference).toContain('<cbc:IssueDate>2026-11-27</cbc:IssueDate>');
    expect(discrepancy).toContain('<cbc:ResponseCode>2</cbc:ResponseCode>');
    expect(discrepancy).toContain(`<cbc:Description>${note.description}</cbc:Description>`);
  });

  it('calcula el CUDE con los valores de la nota y el PIN del software', async () => {
    const document = await buildCreditNote(note, credentials);

    expect(document.number).toBe('NC1');
    expect(document.cude).toBe(await expectedCude('NC1'));
    expect(document.xml).toContain(`<cbc:UUID schemeID="2" schemeName="CUDE-SHA384">${document.cude}</cbc:UUID>`);
    expect(document.softwareSecurityCode).toBe(
      await sha384Hex(`${credentials.softwareId}${credentials.softwarePin}NC1`),
    );
  });

  it('firma la nota con XAdES-EPES verificable con la llave publica del certificado', async () => {
    const { xml } = await buildCreditNote(note, credentials);
    const signature = await verifyEnvelopedSignature(xml, 'CreditNote');

    expect(signature.rootNamespaces).toMatch(/^xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" /);
    expect(signature.digestValues).toEqual(signature.expectedDigests);
    expect(signature.signatureValid).toBe(true);
  });

  it('trae la estructura minima de nota credito', async () => {
    const { xml } = await buildCreditNote(note, credentials);

    expect(xml).toContain('<cbc:CustomizationID>20</cbc:CustomizationID>');
    expect(xml).toContain('<cbc:ProfileID>DIAN 2.1: Nota Crédito de Factura Electrónica de Venta</cbc:ProfileID>');
    expect(xml).toContain('<cbc:CreditNoteTypeCode>91</cbc:CreditNoteTypeCode>');
    expect(xml).not.toContain('<sts:InvoiceControl>');
    expect(between(xml, '<cac:CreditNoteLine>', '</cac:CreditNoteLine>')).toContain(
      '<cbc:CreditedQuantity unitCode="94">1.000000</cbc:CreditedQuantity>',
    );
    expect(between(xml, '<cac:LegalMonetaryTotal>', '</cac:LegalMonetaryTotal>')).toContain(
      '<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>',
    );
  });

  it('nombra el XML y el ZIP con el prefijo de nota credito', async () => {
    const document = await buildCreditNote(note, credentials);

    expect(document.xmlFileName).toBe('nc09020717920002600000003.xml');
    expect(document.zipFileName).toBe('z09020717920002600000003.zip');
  });
});

describe('nota debito que ajusta una factura', () => {
  const debit: NoteInput = { ...note, prefix: 'ND', description: 'Ajuste del valor de la factura por cambio de precio' };

  it('referencia la factura, calcula el CUDE y se firma', async () => {
    const document = await buildDebitNote(debit, credentials);
    const signature = await verifyEnvelopedSignature(document.xml, 'DebitNote');

    expect(document.number).toBe('ND1');
    expect(document.cude).toBe(await expectedCude('ND1'));
    expect(between(document.xml, '<cac:BillingReference>', '</cac:BillingReference>')).toContain(
      `<cbc:UUID schemeName="CUFE-SHA384">${INVOICE_CUFE}</cbc:UUID>`,
    );
    expect(signature.rootNamespaces).toMatch(/^xmlns="urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2" /);
    expect(signature.digestValues).toEqual(signature.expectedDigests);
    expect(signature.signatureValid).toBe(true);
  });

  it('trae la estructura minima de nota debito', async () => {
    const { xml, xmlFileName } = await buildDebitNote(debit, credentials);

    expect(xml).toContain('<cbc:CustomizationID>30</cbc:CustomizationID>');
    expect(xml).toContain('<cbc:ProfileID>DIAN 2.1: Nota Débito de Factura Electrónica de Venta</cbc:ProfileID>');
    expect(xml).not.toMatch(/TypeCode>/);
    expect(between(xml, '<cac:DiscrepancyResponse>', '</cac:DiscrepancyResponse>')).toContain(
      '<cbc:ResponseCode>3</cbc:ResponseCode>',
    );
    expect(between(xml, '<cac:RequestedMonetaryTotal>', '</cac:RequestedMonetaryTotal>')).toContain(
      '<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>',
    );
    expect(xml).not.toContain('LegalMonetaryTotal');
    expect(between(xml, '<cac:DebitNoteLine>', '</cac:DebitNoteLine>')).toContain(
      '<cbc:DebitedQuantity unitCode="94">1.000000</cbc:DebitedQuantity>',
    );
    expect(xmlFileName.startsWith('nd')).toBe(true);
  });
});

describe('CUDE de notas', () => {
  it('reproduce el CUDE del ejemplo de nota credito del Anexo Tecnico 1.9', async () => {
    const cude = await computeDocumentKey({
      number: '8110007871',
      issueDate: '2019-01-12',
      issueTime: '07:00:00-05:00',
      lineExtensionAmount: '5000.00',
      taxAmounts: { iva: '950.00', inc: '0.00', ica: '0.00' },
      payableAmount: '5950.00',
      issuerNit: '900373076',
      buyerId: '8355990',
      secret: '12301',
      profileExecutionId: '1',
    });

    expect(cude).toBe(
      '907e4444decc9e59c160a2fb3b6659b33dc5b632a5008922b9a62f83f757b1c448e47f5867f2b50dbdb96f48c7681168',
    );
  });
});
