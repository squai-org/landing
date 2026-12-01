import qrcode from 'qrcode-generator';
import { loadSigningCertificate } from './certificate.ts';
import { consultationUrl, environmentOf, fileStem, type DianEnvironment } from './invoice.ts';
import { onePagePdf, type PdfLine, type PdfRect, type PdfText } from './pdf.ts';
import { signEnveloped } from './xades.ts';
import { element, withNamespaces, xmlDocument, type XmlElement } from './xml.ts';
import { elementsByLocalName, findElements, textOf } from './xml-read.ts';
import { zipFiles, type ZipTimestamp } from './zip.ts';

interface InvoiceParty {
  name: string;
  id: string;
  idAttributes: Record<string, string>;
  taxLevelCode: string;
  taxScheme: { id: string; name: string };
  addressLine: string;
  city: string;
  department: string;
}

interface InvoiceSummary {
  environment: DianEnvironment;
  profileExecutionId: string;
  number: string;
  consecutive: number;
  cufe: string;
  issueDate: string;
  issueTime: string;
  resolution: { number: string; prefix: string; from: string; to: string; validFrom: string; validTo: string };
  supplier: InvoiceParty;
  customer: InvoiceParty;
  paymentMeansCode: string;
  line: { description: string; quantity: string; price: string; amount: string };
  totals: { currency: string; base: string; tax: string; taxPercent: string | null; total: string };
}

const section = (xml: string, localName: string): string => elementsByLocalName(xml, localName)[0] ?? '';

const readParty = (xml: string): InvoiceParty => {
  const taxScheme = section(xml, 'PartyTaxScheme');
  const companyId = findElements(taxScheme, 'CompanyID')[0];
  const scheme = section(taxScheme, 'TaxScheme');
  return {
    name: textOf(taxScheme, 'RegistrationName'),
    id: textOf(taxScheme, 'CompanyID'),
    idAttributes: companyId?.attributes ?? {},
    taxLevelCode: textOf(taxScheme, 'TaxLevelCode'),
    taxScheme: { id: textOf(scheme, 'ID'), name: textOf(scheme, 'Name') },
    addressLine: textOf(xml, 'Line'),
    city: textOf(xml, 'CityName'),
    department: textOf(xml, 'CountrySubentity'),
  };
};

const readInvoice = (xml: string): InvoiceSummary => {
  const profileExecutionId = textOf(xml, 'ProfileExecutionID');
  const head = xml.slice(Math.max(0, xml.search(/<\/(?:[\w.-]+:)?ProfileExecutionID>/)));
  const number = textOf(head, 'ID');
  const prefix = textOf(xml, 'Prefix');
  const firstLine = xml.search(/<(?:[\w.-]+:)?InvoiceLine[\s>]/);
  const headerTax = section(firstLine < 0 ? xml : xml.slice(0, firstLine), 'TaxTotal');
  const monetary = section(xml, 'LegalMonetaryTotal');
  const line = section(xml, 'InvoiceLine');

  return {
    environment: environmentOf(profileExecutionId),
    profileExecutionId,
    number,
    consecutive: Number(number.slice(prefix.length)),
    cufe: textOf(head, 'UUID'),
    issueDate: textOf(head, 'IssueDate'),
    issueTime: textOf(head, 'IssueTime'),
    resolution: {
      number: textOf(xml, 'InvoiceAuthorization'),
      prefix,
      from: textOf(xml, 'From'),
      to: textOf(xml, 'To'),
      validFrom: textOf(xml, 'StartDate'),
      validTo: textOf(xml, 'EndDate'),
    },
    supplier: readParty(section(xml, 'AccountingSupplierParty')),
    customer: readParty(section(xml, 'AccountingCustomerParty')),
    paymentMeansCode: textOf(xml, 'PaymentMeansCode'),
    line: {
      description: textOf(line, 'Description'),
      quantity: textOf(line, 'InvoicedQuantity'),
      price: textOf(line, 'PriceAmount'),
      amount: textOf(line, 'LineExtensionAmount'),
    },
    totals: {
      currency: findElements(monetary, 'PayableAmount')[0]?.attributes.currencyID ?? '',
      base: textOf(monetary, 'LineExtensionAmount'),
      tax: headerTax ? textOf(headerTax, 'TaxAmount') : '0.00',
      taxPercent: headerTax ? textOf(headerTax, 'Percent') : null,
      total: textOf(monetary, 'PayableAmount'),
    },
  };
};

const NAMESPACES = {
  '': 'urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ds: 'http://www.w3.org/2000/09/xmldsig#',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
  xades: 'http://uri.etsi.org/01903/v1.3.2#',
  xades141: 'http://uri.etsi.org/01903/v1.4.1#',
};

const DIAN_VALIDATOR = 'Unidad Especial Dirección de Impuestos y Aduanas Nacionales';
const VALIDATED = '02';

const partyTaxScheme = (name: string, party: InvoiceParty) =>
  element(
    name,
    {},
    element(
      'cac:PartyTaxScheme',
      {},
      element('cbc:RegistrationName', {}, party.name),
      element('cbc:CompanyID', party.idAttributes, party.id),
      element('cbc:TaxLevelCode', {}, party.taxLevelCode),
      element('cac:TaxScheme', {}, element('cbc:ID', {}, party.taxScheme.id), element('cbc:Name', {}, party.taxScheme.name)),
    ),
  );

const embedded = (xml: string) =>
  element(
    'cac:Attachment',
    {},
    element(
      'cac:ExternalReference',
      {},
      element('cbc:MimeCode', {}, 'text/xml'),
      element('cbc:EncodingCode', {}, 'UTF-8'),
      element('cbc:Description', {}, xml),
    ),
  );

const attachedDocument = (
  invoice: InvoiceSummary,
  invoiceXml: string,
  applicationResponseXml: string,
  validation: { date: string; time: string },
) => {
  const build = (signature: XmlElement | null): XmlElement =>
    withNamespaces(
      element(
        'AttachedDocument',
        {},
        element('ext:UBLExtensions', {}, element('ext:UBLExtension', {}, element('ext:ExtensionContent', {}, signature))),
        element('cbc:UBLVersionID', {}, 'UBL 2.1'),
        element('cbc:CustomizationID', {}, 'Documentos adjuntos'),
        element('cbc:ProfileID', {}, 'Factura Electrónica de Venta'),
        element('cbc:ProfileExecutionID', {}, invoice.profileExecutionId),
        element('cbc:ID', {}, invoice.number),
        element('cbc:IssueDate', {}, validation.date),
        element('cbc:IssueTime', {}, validation.time),
        element('cbc:DocumentType', {}, 'Contenedor de Factura Electrónica'),
        element('cbc:ParentDocumentID', {}, invoice.number),
        partyTaxScheme('cac:SenderParty', invoice.supplier),
        partyTaxScheme('cac:ReceiverParty', invoice.customer),
        embedded(invoiceXml),
        element(
          'cac:ParentDocumentLineReference',
          {},
          element('cbc:LineID', {}, '1'),
          element(
            'cac:DocumentReference',
            {},
            element('cbc:ID', {}, invoice.number),
            element('cbc:UUID', { schemeName: 'CUFE-SHA384' }, invoice.cufe),
            element('cbc:IssueDate', {}, invoice.issueDate),
            element('cbc:DocumentType', {}, 'ApplicationResponse'),
            embedded(applicationResponseXml),
            element(
              'cac:ResultOfVerification',
              {},
              element('cbc:ValidatorID', {}, DIAN_VALIDATOR),
              element('cbc:ValidationResultCode', {}, VALIDATED),
              element('cbc:ValidationDate', {}, validation.date),
              element('cbc:ValidationTime', {}, validation.time),
            ),
          ),
        ),
      ),
      NAMESPACES,
    );
  return build;
};

const money = (amount: string) => {
  const [integer = '0', decimals = '00'] = amount.split('.');
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decimals.padEnd(2, '0').slice(0, 2)}`;
};

const quantity = (value: string) => String(Number(value) || value);

const ID_TYPES: Record<string, string> = {
  '13': 'Cédula de ciudadanía',
  '22': 'Cédula de extranjería',
  '31': 'NIT',
  '41': 'Pasaporte',
  '42': 'Documento de identificación extranjero',
  '50': 'NIT de otro país',
};

const PAYMENT_MEANS: Record<string, string> = {
  '47': 'Transferencia débito bancaria',
  '48': 'Tarjeta crédito',
  '49': 'Tarjeta débito',
  ZZZ: 'Otro',
};

const partyId = (party: InvoiceParty) => {
  const dv = party.idAttributes.schemeName === '31' && party.idAttributes.schemeID ? `-${party.idAttributes.schemeID}` : '';
  return `${party.id}${dv}`;
};

const PAGE = { width: 612, height: 792, margin: 40 };
const QR_MODULE = 2.4;

const qrRects = (text: string, left: number, top: number): PdfRect[] => {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const rects: PdfRect[] = [];
  for (let row = 0; row < size; row += 1) {
    let column = 0;
    while (column < size) {
      if (!code.isDark(row, column)) {
        column += 1;
        continue;
      }
      const start = column;
      while (column < size && code.isDark(row, column)) column += 1;
      rects.push({
        x: left + start * QR_MODULE,
        y: top - (row + 1) * QR_MODULE,
        width: (column - start) * QR_MODULE,
        height: QR_MODULE,
      });
    }
  }
  return rects;
};

const invoicePdf = (invoice: InvoiceSummary): Uint8Array => {
  const { margin, width } = PAGE;
  const right = 360;
  const texts: PdfText[] = [];
  const write = (x: number, y: number, text: string, size = 9, bold = false) => texts.push({ x, y, size, text, bold });
  const rule = (y: number): PdfLine => ({ from: [margin, y], to: [width - margin, y] });
  const { supplier, customer, totals, line, resolution } = invoice;
  const currency = totals.currency ? ` ${totals.currency}` : '';

  write(margin, 750, supplier.name, 14, true);
  write(margin, 734, `NIT ${partyId(supplier)}`);
  write(margin, 722, supplier.addressLine);
  write(margin, 710, [supplier.city, supplier.department].filter(Boolean).join(', '));
  write(margin, 698, `Responsabilidad fiscal: ${supplier.taxLevelCode}`);

  write(right, 750, 'FACTURA ELECTRÓNICA DE VENTA', 11, true);
  write(right, 734, `No. ${invoice.number}`, 11, true);
  write(right, 720, `Fecha de emisión: ${invoice.issueDate}`);
  write(right, 708, `Hora de emisión: ${invoice.issueTime}`);
  write(right, 696, 'Forma de pago: Contado');
  write(right, 684, `Medio de pago: ${PAYMENT_MEANS[invoice.paymentMeansCode] ?? invoice.paymentMeansCode}`);

  write(margin, 655, 'Adquiriente', 10, true);
  write(margin, 641, customer.name);
  write(margin, 629, `${ID_TYPES[customer.idAttributes.schemeName ?? ''] ?? 'Identificación'}: ${partyId(customer)}`);

  write(margin, 595, 'Descripción', 9, true);
  write(330, 595, 'Cantidad', 9, true);
  write(400, 595, 'Valor unitario', 9, true);
  write(480, 595, 'Valor', 9, true);
  write(margin, 574, line.description.slice(0, 60));
  write(330, 574, quantity(line.quantity));
  write(400, 574, money(line.price));
  write(480, 574, money(line.amount));

  write(400, 545, 'Subtotal');
  write(480, 545, `${money(totals.base)}${currency}`);
  write(400, 531, totals.taxPercent ? `IVA ${quantity(totals.taxPercent)} %` : 'IVA exento');
  write(480, 531, `${money(totals.tax)}${currency}`);
  write(400, 517, 'Total', 10, true);
  write(480, 517, `${money(totals.total)}${currency}`, 10, true);

  write(margin, 485, `Autorización de numeración de facturación DIAN No. ${resolution.number}, vigente del ${resolution.validFrom} al ${resolution.validTo}`, 8);
  write(margin, 473, `Prefijo ${resolution.prefix}, rango autorizado del ${resolution.from} al ${resolution.to}`, 8);

  write(margin, 445, 'CUFE', 9, true);
  write(margin, 433, invoice.cufe.slice(0, 48), 8);
  write(margin, 422, invoice.cufe.slice(48), 8);

  const qrTop = 405;
  write(200, 395, 'Consulte esta factura en el catálogo de la DIAN escaneando el código QR.', 8);

  write(margin, 60, 'Representación gráfica de la factura electrónica de venta.', 8);
  write(margin, 48, `Software propio de ${supplier.name}, NIT ${partyId(supplier)}.`, 8);

  return onePagePdf({
    width: PAGE.width,
    height: PAGE.height,
    texts,
    lines: [rule(670), rule(610), rule(588), rule(562)],
    rects: qrRects(consultationUrl(invoice.environment, invoice.cufe), margin, qrTop),
  });
};

const zipTimestamp = (date: string, time: string): ZipTimestamp => {
  const [year = 1980, month = 1, day = 1] = date.split('-').map(Number);
  const [hour = 0, minute = 0, second = 0] = time.slice(0, 8).split(':').map(Number);
  return { year, month, day, hour, minute, second };
};

export interface InvoiceAttachmentInput {
  invoiceXml: string;
  applicationResponseXml: string;
  certificate: string;
}

export interface InvoiceAttachment {
  number: string;
  fileName: string;
  zip: Uint8Array;
}

export const buildInvoiceAttachment = async (input: InvoiceAttachmentInput): Promise<InvoiceAttachment> => {
  const invoice = readInvoice(input.invoiceXml);
  const validation = {
    date: textOf(input.applicationResponseXml, 'IssueDate') || invoice.issueDate,
    time: textOf(input.applicationResponseXml, 'IssueTime') || invoice.issueTime,
  };
  const certificate = await loadSigningCertificate(input.certificate);
  const signed = await signEnveloped(attachedDocument(invoice, input.invoiceXml, input.applicationResponseXml, validation), certificate, {
    id: `xmldsig-ad-${invoice.cufe.slice(0, 32)}`,
    signingTime: `${validation.date}T${validation.time}`,
  });
  const stem = fileStem(invoice.supplier.id, invoice.issueDate.slice(0, 4), invoice.consecutive);

  return {
    number: invoice.number,
    fileName: `z${stem}.zip`,
    zip: await zipFiles(
      [
        { name: `ad${stem}.xml`, content: xmlDocument(signed) },
        { name: `ad${stem}.pdf`, content: new Uint8Array(invoicePdf(invoice)) },
      ],
      zipTimestamp(validation.date, validation.time),
    ),
  };
};
