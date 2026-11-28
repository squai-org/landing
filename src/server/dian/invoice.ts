import { buyerDocumentRules, nitCheckDigit, type Buyer } from './buyer.ts';
import { loadSigningCertificate } from './certificate.ts';
import { computeDocumentKey, computeSoftwareSecurityCode } from './keys.ts';
import { signEnveloped } from './xades.ts';
import { element, withNamespaces, xmlDocument, type XmlElement } from './xml.ts';
import { zipSingleFile } from './zip.ts';

export type DianEnvironment = 'production' | 'test';

export interface Resolution {
  number: string;
  prefix: string;
  from: number;
  to: number;
  validFrom: string;
  validTo: string;
  technicalKey: string;
}

export interface IssuerAddress {
  line: string;
  cityCode: string;
  cityName: string;
  departmentCode: string;
  departmentName: string;
  countryCode: string;
  countryName: string;
}

export interface Issuer {
  name: string;
  nit: string;
  dv: string;
  taxLevelCode: string;
  address: IssuerAddress;
}

interface DocumentInput {
  environment: DianEnvironment;
  consecutive: number;
  issuedAt: Date;
  fileSequence: number;
  issuer: Issuer;
  item: { code: string; description: string };
  total: number;
  paymentMeansCode: string;
  exchangeRate?: ExchangeRate;
  buyer?: InvoiceBuyer;
}

export interface InvoiceBuyer extends Buyer {
  name: string;
  email: string;
}

export interface ExchangeRate {
  targetCurrency: string;
  rate: number;
  date: string;
}

export interface InvoiceInput extends DocumentInput {
  resolution: Resolution;
}

export interface InvoiceReference {
  number: string;
  cufe: string;
  issueDate: string;
}

export interface NoteInput extends DocumentInput {
  prefix: string;
  invoice: InvoiceReference;
  description: string;
}

export interface DianCredentials {
  certificate: string;
  softwareId: string;
  softwarePin: string;
}

interface SignedDocument {
  number: string;
  issueDate: string;
  softwareSecurityCode: string;
  xml: string;
  xmlFileName: string;
  zip: Uint8Array;
  zipFileName: string;
}

export interface ElectronicDocument extends SignedDocument {
  cufe: string;
}

export interface ElectronicNote extends SignedDocument {
  cude: string;
}

interface DocumentKind {
  root: string;
  customizationId: string;
  profileId: string;
  keyName: 'CUFE' | 'CUDE';
  filePrefix: string;
  monetaryTotal: string;
  line: string;
  quantity: string;
}

const INVOICE: DocumentKind = {
  root: 'Invoice',
  customizationId: '10',
  profileId: 'DIAN 2.1: Factura Electrónica de Venta',
  keyName: 'CUFE',
  filePrefix: 'fv',
  monetaryTotal: 'cac:LegalMonetaryTotal',
  line: 'cac:InvoiceLine',
  quantity: 'cbc:InvoicedQuantity',
};

const CREDIT_NOTE: DocumentKind = {
  root: 'CreditNote',
  customizationId: '20',
  profileId: 'DIAN 2.1: Nota Crédito de Factura Electrónica de Venta',
  keyName: 'CUDE',
  filePrefix: 'nc',
  monetaryTotal: 'cac:LegalMonetaryTotal',
  line: 'cac:CreditNoteLine',
  quantity: 'cbc:CreditedQuantity',
};

const DEBIT_NOTE: DocumentKind = {
  root: 'DebitNote',
  customizationId: '30',
  profileId: 'DIAN 2.1: Nota Débito de Factura Electrónica de Venta',
  keyName: 'CUDE',
  filePrefix: 'nd',
  monetaryTotal: 'cac:RequestedMonetaryTotal',
  line: 'cac:DebitNoteLine',
  quantity: 'cbc:DebitedQuantity',
};

const CREDIT_NOTE_ANNULMENT = '2';
const DEBIT_NOTE_VALUE_CHANGE = '3';

const PROFILE_EXECUTION_ID: Record<DianEnvironment, string> = { production: '1', test: '2' };

const CATALOG_URL: Record<DianEnvironment, string> = {
  production: 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=',
  test: 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=',
};

export const consultationUrl = (environment: DianEnvironment, documentKey: string): string =>
  `${CATALOG_URL[environment]}${documentKey}`;

export const environmentOf = (profileExecutionId: string): DianEnvironment =>
  profileExecutionId === PROFILE_EXECUTION_ID.production ? 'production' : 'test';

const DIAN_NIT = { nit: '800197268', dv: '4' };
const DIAN_AGENCY = { schemeAgencyID: '195', schemeAgencyName: 'CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)' };
const NIT_SCHEME = '31';
const FINAL_CONSUMER = { id: '222222222222', name: 'consumidor final', schemeName: '13', taxLevelCode: 'R-99-PN' };
const IVA = { id: '01', name: 'IVA', rate: 19 };

const UBL_NAMESPACES = {
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ds: 'http://www.w3.org/2000/09/xmldsig#',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
  sts: 'dian:gov:co:facturaelectronica:Structures-2-1',
  xades: 'http://uri.etsi.org/01903/v1.3.2#',
  xades141: 'http://uri.etsi.org/01903/v1.4.1#',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
};

const rootNamespace = (root: string) => `urn:oasis:names:specification:ubl:schema:xsd:${root}-2`;

const schemaLocation = (root: string) =>
  `${rootNamespace(root)} http://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/maindoc/UBL-${root}-2.1.xsd`;

const COLOMBIA_OFFSET_MS = -5 * 60 * 60 * 1000;

const colombiaTime = (instant: Date) => {
  const local = new Date(instant.getTime() + COLOMBIA_OFFSET_MS);
  const iso = local.toISOString();
  return {
    date: iso.slice(0, 10),
    time: `${iso.slice(11, 19)}-05:00`,
    zip: {
      year: local.getUTCFullYear(),
      month: local.getUTCMonth() + 1,
      day: local.getUTCDate(),
      hour: local.getUTCHours(),
      minute: local.getUTCMinutes(),
      second: local.getUTCSeconds(),
    },
  };
};

const money = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const vatIncluded = (total: number, rate: number) => {
  const totalCents = Math.round(total * 100);
  const baseCents = Math.round((totalCents * 100) / (100 + rate));
  return { rate, base: money(baseCents), vat: money(totalCents - baseCents), total: money(totalCents) };
};

const EXEMPT_RATE = 0;

const vatRateFor = (buyer: Buyer | undefined) =>
  buyer && buyerDocumentRules[buyer.documentType].foreign ? EXEMPT_RATE : IVA.rate;

const amount = (name: string, value: string) => element(name, { currencyID: 'COP' }, value);

const taxScheme = (id: string, name: string) =>
  element('cac:TaxScheme', {}, element('cbc:ID', {}, id), element('cbc:Name', {}, name));

const address = (name: string, issuerAddress: IssuerAddress) =>
  element(
    name,
    {},
    element('cbc:ID', {}, issuerAddress.cityCode),
    element('cbc:CityName', {}, issuerAddress.cityName),
    element('cbc:CountrySubentity', {}, issuerAddress.departmentName),
    element('cbc:CountrySubentityCode', {}, issuerAddress.departmentCode),
    element('cac:AddressLine', {}, element('cbc:Line', {}, issuerAddress.line)),
    element(
      'cac:Country',
      {},
      element('cbc:IdentificationCode', {}, issuerAddress.countryCode),
      element('cbc:Name', { languageID: 'es' }, issuerAddress.countryName),
    ),
  );

const nitCompanyId = (nit: string, dv: string) =>
  element('cbc:CompanyID', { ...DIAN_AGENCY, schemeID: dv, schemeName: NIT_SCHEME }, nit);

const vatTotal = (values: ReturnType<typeof vatIncluded>) =>
  element(
    'cac:TaxTotal',
    {},
    amount('cbc:TaxAmount', values.vat),
    element(
      'cac:TaxSubtotal',
      {},
      amount('cbc:TaxableAmount', values.base),
      amount('cbc:TaxAmount', values.vat),
      element('cac:TaxCategory', {}, element('cbc:Percent', {}, `${values.rate}.00`), taxScheme(IVA.id, IVA.name)),
    ),
  );

interface CustomerIdentity {
  accountType: string;
  id: string;
  name: string;
  companyIdAttributes: Record<string, string>;
  email: string | null;
}

const customerIdentity = (buyer: InvoiceBuyer | undefined): CustomerIdentity => {
  if (!buyer) {
    return {
      accountType: '2',
      id: FINAL_CONSUMER.id,
      name: FINAL_CONSUMER.name,
      companyIdAttributes: { schemeName: FINAL_CONSUMER.schemeName },
      email: null,
    };
  }
  const rule = buyerDocumentRules[buyer.documentType];
  const checkDigit: Record<string, string> =
    buyer.documentType === 'nit' ? { schemeID: nitCheckDigit(buyer.documentNumber) } : {};
  return {
    accountType: rule.legalEntity ? '1' : '2',
    id: buyer.documentNumber,
    name: buyer.companyName ?? buyer.name,
    companyIdAttributes: { ...checkDigit, schemeName: rule.dianCode },
    email: buyer.email,
  };
};

const customerParty = (identity: CustomerIdentity) => {
  const companyId = () => element('cbc:CompanyID', { ...DIAN_AGENCY, ...identity.companyIdAttributes }, identity.id);
  return element(
    'cac:AccountingCustomerParty',
    {},
    element('cbc:AdditionalAccountID', {}, identity.accountType),
    element(
      'cac:Party',
      {},
      element('cac:PartyIdentification', {}, element('cbc:ID', identity.companyIdAttributes, identity.id)),
      element('cac:PartyName', {}, element('cbc:Name', {}, identity.name)),
      element(
        'cac:PartyTaxScheme',
        {},
        element('cbc:RegistrationName', {}, identity.name),
        companyId(),
        element('cbc:TaxLevelCode', {}, FINAL_CONSUMER.taxLevelCode),
        taxScheme('ZZ', 'No aplica'),
      ),
      element('cac:PartyLegalEntity', {}, element('cbc:RegistrationName', {}, identity.name), companyId()),
      identity.email ? element('cac:Contact', {}, element('cbc:ElectronicMail', {}, identity.email)) : null,
    ),
  );
};

const paymentExchangeRate = (exchangeRate: ExchangeRate) =>
  element(
    'cac:PaymentExchangeRate',
    {},
    element('cbc:SourceCurrencyCode', {}, 'COP'),
    element('cbc:SourceCurrencyBaseRate', {}, '1.00'),
    element('cbc:TargetCurrencyCode', {}, exchangeRate.targetCurrency),
    element('cbc:TargetCurrencyBaseRate', {}, '1.00'),
    element('cbc:CalculationRate', {}, exchangeRate.rate.toFixed(2)),
    element('cbc:Date', {}, exchangeRate.date),
  );

export const fileStem = (issuerNit: string, year: string, sequence: number): string =>
  `${issuerNit.padStart(10, '0')}000${year.slice(2)}${sequence.toString(16).padStart(8, '0')}`;

interface DocumentContent {
  number: string;
  secret: string;
  registrationPrefix: string;
  invoiceControl: XmlElement | null;
  typeCode: XmlElement | null;
  references: XmlElement[];
}

const signDocument = async (
  kind: DocumentKind,
  input: DocumentInput,
  content: DocumentContent,
  credentials: DianCredentials,
): Promise<SignedDocument & { key: string }> => {
  const { issuer } = input;
  const { number } = content;
  const profileExecutionId = PROFILE_EXECUTION_ID[input.environment];
  const issued = colombiaTime(input.issuedAt);
  const values = vatIncluded(input.total, vatRateFor(input.buyer));
  const buyer = customerIdentity(input.buyer);

  const [key, softwareSecurityCode, certificate] = await Promise.all([
    computeDocumentKey({
      number,
      issueDate: issued.date,
      issueTime: issued.time,
      lineExtensionAmount: values.base,
      taxAmounts: { iva: values.vat, inc: '0.00', ica: '0.00' },
      payableAmount: values.total,
      issuerNit: issuer.nit,
      buyerId: buyer.id,
      secret: content.secret,
      profileExecutionId,
    }),
    computeSoftwareSecurityCode(credentials.softwareId, credentials.softwarePin, number),
    loadSigningCertificate(credentials.certificate),
  ]);

  const qrCode = [
    `NumFac: ${number}`,
    `FecFac: ${issued.date}`,
    `HorFac: ${issued.time}`,
    `NitFac: ${issuer.nit}`,
    `DocAdq: ${buyer.id}`,
    `ValFac: ${values.base}`,
    `ValIva: ${values.vat}`,
    'ValOtroIm: 0.00',
    `ValTolFac: ${values.total}`,
    `${kind.keyName}: ${key}`,
    `QRCode: ${consultationUrl(input.environment, key)}`,
  ].join('\n');

  const dianExtensions = element(
    'sts:DianExtensions',
    {},
    content.invoiceControl,
    element(
      'sts:InvoiceSource',
      {},
      element(
        'cbc:IdentificationCode',
        {
          listAgencyID: '6',
          listAgencyName: 'United Nations Economic Commission for Europe',
          listSchemeURI: 'urn:oasis:names:specification:ubl:codelist:gc:CountryIdentificationCode-2.1',
        },
        'CO',
      ),
    ),
    element(
      'sts:SoftwareProvider',
      {},
      element('sts:ProviderID', { ...DIAN_AGENCY, schemeID: issuer.dv, schemeName: NIT_SCHEME }, issuer.nit),
      element('sts:SoftwareID', DIAN_AGENCY, credentials.softwareId),
    ),
    element('sts:SoftwareSecurityCode', DIAN_AGENCY, softwareSecurityCode),
    element(
      'sts:AuthorizationProvider',
      {},
      element(
        'sts:AuthorizationProviderID',
        { ...DIAN_AGENCY, schemeID: DIAN_NIT.dv, schemeName: NIT_SCHEME },
        DIAN_NIT.nit,
      ),
    ),
    element('sts:QRCode', {}, qrCode),
  );

  const supplier = element(
    'cac:AccountingSupplierParty',
    {},
    element('cbc:AdditionalAccountID', {}, '1'),
    element(
      'cac:Party',
      {},
      element('cac:PartyName', {}, element('cbc:Name', {}, issuer.name)),
      element('cac:PhysicalLocation', {}, address('cac:Address', issuer.address)),
      element(
        'cac:PartyTaxScheme',
        {},
        element('cbc:RegistrationName', {}, issuer.name),
        nitCompanyId(issuer.nit, issuer.dv),
        element('cbc:TaxLevelCode', {}, issuer.taxLevelCode),
        address('cac:RegistrationAddress', issuer.address),
        taxScheme(IVA.id, IVA.name),
      ),
      element(
        'cac:PartyLegalEntity',
        {},
        element('cbc:RegistrationName', {}, issuer.name),
        nitCompanyId(issuer.nit, issuer.dv),
        element('cac:CorporateRegistrationScheme', {}, element('cbc:ID', {}, content.registrationPrefix)),
      ),
    ),
  );

  const build = (signature: XmlElement | null): XmlElement =>
    withNamespaces(
      element(
        kind.root,
        { 'xsi:schemaLocation': schemaLocation(kind.root) },
        element(
          'ext:UBLExtensions',
          {},
          element('ext:UBLExtension', {}, element('ext:ExtensionContent', {}, dianExtensions)),
          element('ext:UBLExtension', {}, element('ext:ExtensionContent', {}, signature)),
        ),
        element('cbc:UBLVersionID', {}, 'UBL 2.1'),
        element('cbc:CustomizationID', {}, kind.customizationId),
        element('cbc:ProfileID', {}, kind.profileId),
        element('cbc:ProfileExecutionID', {}, profileExecutionId),
        element('cbc:ID', {}, number),
        element('cbc:UUID', { schemeID: profileExecutionId, schemeName: `${kind.keyName}-SHA384` }, key),
        element('cbc:IssueDate', {}, issued.date),
        element('cbc:IssueTime', {}, issued.time),
        content.typeCode,
        element('cbc:DocumentCurrencyCode', {}, 'COP'),
        element('cbc:LineCountNumeric', {}, '1'),
        ...content.references,
        supplier,
        customerParty(buyer),
        element(
          'cac:PaymentMeans',
          {},
          element('cbc:ID', {}, '1'),
          element('cbc:PaymentMeansCode', {}, input.paymentMeansCode),
        ),
        input.exchangeRate ? paymentExchangeRate(input.exchangeRate) : null,
        vatTotal(values),
        element(
          kind.monetaryTotal,
          {},
          amount('cbc:LineExtensionAmount', values.base),
          amount('cbc:TaxExclusiveAmount', values.base),
          amount('cbc:TaxInclusiveAmount', values.total),
          amount('cbc:PayableAmount', values.total),
        ),
        element(
          kind.line,
          {},
          element('cbc:ID', {}, '1'),
          element(kind.quantity, { unitCode: '94' }, '1.000000'),
          amount('cbc:LineExtensionAmount', values.base),
          vatTotal(values),
          element(
            'cac:Item',
            {},
            element('cbc:Description', {}, input.item.description),
            element('cac:StandardItemIdentification', {}, element('cbc:ID', { schemeID: '999' }, input.item.code)),
          ),
          element(
            'cac:Price',
            {},
            amount('cbc:PriceAmount', values.base),
            element('cbc:BaseQuantity', { unitCode: '94' }, '1.000000'),
          ),
        ),
      ),
      { '': rootNamespace(kind.root), ...UBL_NAMESPACES },
    );

  const signed = await signEnveloped(build, certificate, {
    id: `xmldsig-${key.slice(0, 32)}`,
    signingTime: `${issued.date}T${issued.time}`,
  });

  const xml = xmlDocument(signed);
  const stem = fileStem(issuer.nit, issued.date.slice(0, 4), input.fileSequence);
  const xmlFileName = `${kind.filePrefix}${stem}.xml`;

  return {
    number,
    issueDate: issued.date,
    key,
    softwareSecurityCode,
    xml,
    xmlFileName,
    zip: await zipSingleFile(xmlFileName, xml, issued.zip),
    zipFileName: `z${stem}.zip`,
  };
};

export const buildElectronicDocument = async (
  input: InvoiceInput,
  credentials: DianCredentials,
): Promise<ElectronicDocument> => {
  const { resolution } = input;
  if (input.consecutive < resolution.from || input.consecutive > resolution.to) {
    throw new Error('El consecutivo esta fuera del rango de la resolucion');
  }

  const invoiceControl = element(
    'sts:InvoiceControl',
    {},
    element('sts:InvoiceAuthorization', {}, resolution.number),
    element(
      'sts:AuthorizationPeriod',
      {},
      element('cbc:StartDate', {}, resolution.validFrom),
      element('cbc:EndDate', {}, resolution.validTo),
    ),
    element(
      'sts:AuthorizedInvoices',
      {},
      element('sts:Prefix', {}, resolution.prefix),
      element('sts:From', {}, String(resolution.from)),
      element('sts:To', {}, String(resolution.to)),
    ),
  );

  const { key, ...document } = await signDocument(
    INVOICE,
    input,
    {
      number: `${resolution.prefix}${input.consecutive}`,
      secret: resolution.technicalKey,
      registrationPrefix: resolution.prefix,
      invoiceControl,
      typeCode: element('cbc:InvoiceTypeCode', {}, '01'),
      references: [],
    },
    credentials,
  );
  return { ...document, cufe: key };
};

const noteReferences = (input: NoteInput, responseCode: string): XmlElement[] => [
  element(
    'cac:DiscrepancyResponse',
    {},
    element('cbc:ResponseCode', {}, responseCode),
    element('cbc:Description', {}, input.description),
  ),
  element(
    'cac:BillingReference',
    {},
    element(
      'cac:InvoiceDocumentReference',
      {},
      element('cbc:ID', {}, input.invoice.number),
      element('cbc:UUID', { schemeName: 'CUFE-SHA384' }, input.invoice.cufe),
      element('cbc:IssueDate', {}, input.invoice.issueDate),
    ),
  ),
];

const signNote = async (
  kind: DocumentKind,
  input: NoteInput,
  typeCode: XmlElement | null,
  responseCode: string,
  credentials: DianCredentials,
): Promise<ElectronicNote> => {
  if (!Number.isSafeInteger(input.consecutive) || input.consecutive <= 0) {
    throw new Error('El consecutivo de la nota debe ser un entero positivo');
  }
  const { key, ...document } = await signDocument(
    kind,
    input,
    {
      number: `${input.prefix}${input.consecutive}`,
      secret: credentials.softwarePin,
      registrationPrefix: input.prefix,
      invoiceControl: null,
      typeCode,
      references: noteReferences(input, responseCode),
    },
    credentials,
  );
  return { ...document, cude: key };
};

export const buildCreditNote = (input: NoteInput, credentials: DianCredentials): Promise<ElectronicNote> =>
  signNote(CREDIT_NOTE, input, element('cbc:CreditNoteTypeCode', {}, '91'), CREDIT_NOTE_ANNULMENT, credentials);

export const buildDebitNote = (input: NoteInput, credentials: DianCredentials): Promise<ElectronicNote> =>
  signNote(DEBIT_NOTE, input, null, DEBIT_NOTE_VALUE_CHANGE, credentials);

