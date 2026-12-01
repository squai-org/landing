import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { buildElectronicDocument, buildInvoiceAttachment, type InvoiceInput } from '../../src/server/dian';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';

const invoice: InvoiceInput = {
  environment: 'test',
  consecutive: 990000001,
  issuedAt: new Date('2026-11-27T15:15:30Z'),
  fileSequence: 990000001,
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

const APPLICATION_RESPONSE = `<?xml version="1.0" encoding="utf-8"?><ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID><cbc:ID>1234567</cbc:ID><cbc:IssueDate>2026-11-27</cbc:IssueDate><cbc:IssueTime>10:16:02-05:00</cbc:IssueTime><cbc:ResponseCode>02</cbc:ResponseCode><cbc:Description>Documento validado por la DIAN</cbc:Description></ApplicationResponse>`;

interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

const inflate = async (bytes: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(),
  );

const unzip = async (zip: Uint8Array): Promise<ZipEntry[]> => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(zip.subarray(offset + 46, offset + 46 + nameLength));
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true);
    entries.push({ name, bytes: await inflate(zip.subarray(dataStart, dataStart + compressedSize)) });
    offset += 46 + nameLength;
  }
  return entries;
};

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

const pdfStrings = (pdf: string) =>
  Array.from(pdf.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g), (match) => (match[1] ?? '').replace(/\\(.)/g, '$1'));

const pdfQrMatrix = (pdf: string): boolean[][] => {
  const rects = Array.from(pdf.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re/g), (match) =>
    match.slice(1, 5).map(Number),
  ) as [number, number, number, number][];
  const module = Math.min(...rects.map(([, , , height]) => height));
  const left = Math.min(...rects.map(([x]) => x));
  const top = Math.max(...rects.map(([, y, , height]) => y + height));
  const size = Math.round((Math.max(...rects.map(([x, , width]) => x + width)) - left) / module);
  const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  for (const [x, y, width, height] of rects) {
    const row = Math.round((top - y - height) / module);
    const first = Math.round((x - left) / module);
    for (let column = first; column < first + Math.round(width / module); column += 1) {
      matrix[row]![column] = true;
    }
    expect(Math.round(height / module)).toBe(1);
  }
  return matrix;
};

const qrMatrix = (text: string): boolean[][] => {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => code.isDark(row, column)));
};

const unescapeXml = (text: string) =>
  text.replace(/&#xD;/g, '\r').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const descriptions = (xml: string) =>
  Array.from(xml.matchAll(/<cbc:Description>([\s\S]*?)<\/cbc:Description>/g), (match) => unescapeXml(match[1] ?? ''));

const attachmentFor = async () => {
  const document = await buildElectronicDocument(invoice, {
    certificate: TEST_CERTIFICATE_PEM,
    softwareId: 'software-de-prueba',
    softwarePin: '12345',
  });
  const attachment = await buildInvoiceAttachment({
    invoiceXml: document.xml,
    applicationResponseXml: APPLICATION_RESPONSE,
    certificate: TEST_CERTIFICATE_PEM,
  });
  const entries = await unzip(attachment.zip);
  const xml = entries.find((entry) => entry.name.endsWith('.xml'));
  const pdf = entries.find((entry) => entry.name.endsWith('.pdf'));
  return {
    document,
    attachment,
    entries,
    attachedDocument: new TextDecoder().decode(xml?.bytes),
    pdf: latin1(pdf?.bytes ?? new Uint8Array()),
  };
};

describe('factura adjunta para el Cliente', () => {
  it('empaqueta el AttachedDocument y el PDF en un ZIP', async () => {
    const { attachment, entries } = await attachmentFor();

    expect(attachment.fileName).toBe('z0902071792000263b023381.zip');
    expect(entries.map((entry) => entry.name).sort()).toEqual([
      'ad0902071792000263b023381.pdf',
      'ad0902071792000263b023381.xml',
    ]);
  });

  it('el AttachedDocument contiene la factura firmada y la respuesta de validacion de la DIAN', async () => {
    const { document, attachedDocument } = await attachmentFor();

    expect(attachedDocument).toMatch(/^<\?xml[^>]*\?><AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2"/);
    expect(attachedDocument).toContain('<cbc:ParentDocumentID>SETP990000001</cbc:ParentDocumentID>');
    expect(attachedDocument).toContain(`<cbc:UUID schemeName="CUFE-SHA384">${document.cufe}</cbc:UUID>`);
    expect(attachedDocument).toContain('<cbc:ValidationResultCode>02</cbc:ValidationResultCode>');
    expect(attachedDocument).toContain('<cbc:ValidationDate>2026-11-27</cbc:ValidationDate>');
    expect(attachedDocument).toContain('<ds:SignatureValue');
    expect(descriptions(attachedDocument)).toEqual(expect.arrayContaining([document.xml, APPLICATION_RESPONSE]));
  });

  it('el PDF es de una pagina y muestra los datos de la factura con los valores en centavos', async () => {
    const { document, pdf } = await attachmentFor();
    const text = pdfStrings(pdf).join('\n');

    expect(pdf.startsWith('%PDF-1.')).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(text).toContain('SETP990000001');
    expect(text).toContain('EMISOR DE PRUEBA S.A.S.');
    expect(text).toContain('902071792-0');
    expect(text).toContain('222222222222');
    expect(text).toContain('Programa de prueba');
    expect(text).toContain('335.294,12');
    expect(text).toContain('63.705,88');
    expect(text).toContain('399.000,00');
    expect(text).toContain('18760000001');
    expect(text.replace(/\n/g, '')).toContain(document.cufe);
  });

  it('el QR del PDF codifica la URL de consulta del CUFE en la DIAN', async () => {
    const { document, pdf } = await attachmentFor();

    expect(pdfQrMatrix(pdf)).toEqual(
      qrMatrix(`https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=${document.cufe}`),
    );
  });
});
