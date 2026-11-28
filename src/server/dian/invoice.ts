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

export interface InvoiceInput {
  environment: DianEnvironment;
  consecutive: number;
  issuedAt: Date;
  fileSequence: number;
  resolution: Resolution;
  issuer: Issuer;
  item: { code: string; description: string };
  total: number;
  paymentMeansCode: string;
  exchangeRate?: ExchangeRate;
}

export interface ExchangeRate {
  targetCurrency: string;
  rate: number;
  date: string;
}

export interface DianCredentials {
  certificate: string;
  softwareId: string;
  softwarePin: string;
}

export interface ElectronicDocument {
  number: string;
  cufe: string;
  softwareSecurityCode: string;
  xml: string;
  xmlFileName: string;
  zip: Uint8Array;
  zipFileName: string;
}

const PROFILE_EXECUTION_ID: Record<DianEnvironment, string> = { production: '1', test: '2' };

const CATALOG_URL: Record<DianEnvironment, string> = {
  production: 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=',
  test: 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=',
};

const DIAN_NIT = { nit: '800197268', dv: '4' };
const DIAN_AGENCY = { schemeAgencyID: '195', schemeAgencyName: 'CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)' };
const NIT_SCHEME = '31';
const FINAL_CONSUMER = { id: '222222222222', name: 'consumidor final', schemeName: '13', taxLevelCode: 'R-99-PN' };
const IVA = { id: '01', name: 'IVA', rate: 19 };

const NAMESPACES = {
  '': 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ds: 'http://www.w3.org/2000/09/xmldsig#',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
  sts: 'dian:gov:co:facturaelectronica:Structures-2-1',
  xades: 'http://uri.etsi.org/01903/v1.3.2#',
  xades141: 'http://uri.etsi.org/01903/v1.4.1#',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
};

const SCHEMA_LOCATION =
  'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2 http://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/maindoc/UBL-Invoice-2.1.xsd';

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

const vatIncluded = (total: number) => {
  const totalCents = Math.round(total * 100);
  const baseCents = Math.round((totalCents * 100) / (100 + IVA.rate));
  return { base: money(baseCents), vat: money(totalCents - baseCents), total: money(totalCents) };
};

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
      element('cac:TaxCategory', {}, element('cbc:Percent', {}, `${IVA.rate}.00`), taxScheme(IVA.id, IVA.name)),
    ),
  );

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

const fileStem =(issuerNit: string, year: string, sequence: number): string =>
  `${issuerNit.padStart(10, '0')}000${year.slice(2)}${sequence.toString(16).padStart(8, '0')}`;

export const buildElectronicDocument = async (
  input: InvoiceInput,
  credentials: DianCredentials,
): Promise<ElectronicDocument> => {
  const { resolution, issuer } = input;
  if (input.consecutive < resolution.from || input.consecutive > resolution.to) {
    throw new Error('El consecutivo esta fuera del rango de la resolucion');
  }

  const number = `${resolution.prefix}${input.consecutive}`;
  const profileExecutionId = PROFILE_EXECUTION_ID[input.environment];
  const issued = colombiaTime(input.issuedAt);
  const values = vatIncluded(input.total);

  const [cufe, softwareSecurityCode, certificate] = await Promise.all([
    computeDocumentKey({
      number,
      issueDate: issued.date,
      issueTime: issued.time,
      lineExtensionAmount: values.base,
      taxAmounts: { iva: values.vat, inc: '0.00', ica: '0.00' },
      payableAmount: values.total,
      issuerNit: issuer.nit,
      buyerId: FINAL_CONSUMER.id,
      secret: resolution.technicalKey,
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
    `DocAdq: ${FINAL_CONSUMER.id}`,
    `ValFac: ${values.base}`,
    `ValIva: ${values.vat}`,
    'ValOtroIm: 0.00',
    `ValTolFac: ${values.total}`,
    `CUFE: ${cufe}`,
    `QRCode: ${CATALOG_URL[input.environment]}${cufe}`,
  ].join('\n');

  const dianExtensions = element(
    'sts:DianExtensions',
    {},
    element(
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
    ),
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
        element('cac:CorporateRegistrationScheme', {}, element('cbc:ID', {}, resolution.prefix)),
      ),
    ),
  );

  const finalConsumerId = (name: string) =>
    element(name, { ...DIAN_AGENCY, schemeName: FINAL_CONSUMER.schemeName }, FINAL_CONSUMER.id);

  const customer = element(
    'cac:AccountingCustomerParty',
    {},
    element('cbc:AdditionalAccountID', {}, '2'),
    element(
      'cac:Party',
      {},
      element(
        'cac:PartyIdentification',
        {},
        element('cbc:ID', { schemeName: FINAL_CONSUMER.schemeName }, FINAL_CONSUMER.id),
      ),
      element('cac:PartyName', {}, element('cbc:Name', {}, FINAL_CONSUMER.name)),
      element(
        'cac:PartyTaxScheme',
        {},
        element('cbc:RegistrationName', {}, FINAL_CONSUMER.name),
        finalConsumerId('cbc:CompanyID'),
        element('cbc:TaxLevelCode', {}, FINAL_CONSUMER.taxLevelCode),
        taxScheme('ZZ', 'No aplica'),
      ),
      element(
        'cac:PartyLegalEntity',
        {},
        element('cbc:RegistrationName', {}, FINAL_CONSUMER.name),
        finalConsumerId('cbc:CompanyID'),
      ),
    ),
  );

  const build = (signature: XmlElement | null): XmlElement =>
    withNamespaces(
      element(
        'Invoice',
        { 'xsi:schemaLocation': SCHEMA_LOCATION },
        element(
          'ext:UBLExtensions',
          {},
          element('ext:UBLExtension', {}, element('ext:ExtensionContent', {}, dianExtensions)),
          element('ext:UBLExtension', {}, element('ext:ExtensionContent', {}, signature)),
        ),
        element('cbc:UBLVersionID', {}, 'UBL 2.1'),
        element('cbc:CustomizationID', {}, '10'),
        element('cbc:ProfileID', {}, 'DIAN 2.1: Factura Electrónica de Venta'),
        element('cbc:ProfileExecutionID', {}, profileExecutionId),
        element('cbc:ID', {}, number),
        element('cbc:UUID', { schemeID: profileExecutionId, schemeName: 'CUFE-SHA384' }, cufe),
        element('cbc:IssueDate', {}, issued.date),
        element('cbc:IssueTime', {}, issued.time),
        element('cbc:InvoiceTypeCode', {}, '01'),
        element('cbc:DocumentCurrencyCode', {}, 'COP'),
        element('cbc:LineCountNumeric', {}, '1'),
        supplier,
        customer,
        element(
          'cac:PaymentMeans',
          {},
          element('cbc:ID', {}, '1'),
          element('cbc:PaymentMeansCode', {}, input.paymentMeansCode),
        ),
        input.exchangeRate ? paymentExchangeRate(input.exchangeRate) : null,
        vatTotal(values),
        element(
          'cac:LegalMonetaryTotal',
          {},
          amount('cbc:LineExtensionAmount', values.base),
          amount('cbc:TaxExclusiveAmount', values.base),
          amount('cbc:TaxInclusiveAmount', values.total),
          amount('cbc:PayableAmount', values.total),
        ),
        element(
          'cac:InvoiceLine',
          {},
          element('cbc:ID', {}, '1'),
          element('cbc:InvoicedQuantity', { unitCode: '94' }, '1.000000'),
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
      NAMESPACES,
    );

  const signed = await signEnveloped(build, certificate, {
    id: `xmldsig-${cufe.slice(0, 32)}`,
    signingTime: `${issued.date}T${issued.time}`,
  });

  const xml = xmlDocument(signed);
  const stem = fileStem(issuer.nit, issued.date.slice(0, 4), input.fileSequence);
  const xmlFileName = `fv${stem}.xml`;

  return {
    number,
    cufe,
    softwareSecurityCode,
    xml,
    xmlFileName,
    zip: await zipSingleFile(xmlFileName, xml, issued.zip),
    zipFileName: `z${stem}.zip`,
  };
};
