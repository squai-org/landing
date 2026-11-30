import { z } from 'zod';
import { CURRENCIES } from '../../config/checkout';
import { BUYER_DOCUMENT_TYPES, buyerDocumentRules, type Buyer, type BuyerDocumentType } from '../dian';
import {
  countryCodeField,
  emailField,
  nameField,
  phoneField,
  referralSourceField,
  turnstileTokenField,
} from './common';

const INVOICE_REQUESTED = new Set<unknown>(['on', 'true', true]);

const FOREIGN_NUMBER = { pattern: /^[A-Z0-9]{3,20}$/, message: 'Escribe el número del documento con letras y números.' };

const DOCUMENT_NUMBERS: Record<BuyerDocumentType, { pattern: RegExp; message: string }> = {
  cc: { pattern: /^[1-9]\d{2,9}$/, message: 'Escribe el número de cédula, solo números.' },
  ce: { pattern: /^[1-9]\d{2,11}$/, message: 'Escribe el número de cédula de extranjería, solo números.' },
  nit: { pattern: /^[1-9]\d{4,9}$/, message: 'Escribe el NIT solo con números, sin el dígito de verificación.' },
  passport: FOREIGN_NUMBER,
  foreign_id: FOREIGN_NUMBER,
  foreign_nit: FOREIGN_NUMBER,
};

const isDocumentType = (value: unknown): value is BuyerDocumentType =>
  typeof value === 'string' && (BUYER_DOCUMENT_TYPES as readonly string[]).includes(value);

const text = (value: unknown) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

const normalizeDocumentNumber = (type: BuyerDocumentType, raw: unknown) => {
  const compact = text(raw).replace(/[\s.]/g, '').toUpperCase();
  return buyerDocumentRules[type].foreign ? compact.replace(/-/g, '') : compact;
};

const parseBuyer = (rawType: unknown, rawNumber: unknown, rawCompany: unknown) => {
  const issues: Record<string, string> = {};
  const type = text(rawType).toLowerCase();
  if (!isDocumentType(type)) {
    issues.buyer_document_type = 'Selecciona el tipo de documento.';
    return { issues, value: null };
  }

  const documentNumber = normalizeDocumentNumber(type, rawNumber);
  const rule = DOCUMENT_NUMBERS[type];
  if (!rule.pattern.test(documentNumber)) issues.buyer_document_number = rule.message;

  const companyName = type === 'nit' ? text(rawCompany) : null;
  if (companyName !== null && companyName.length < 2) issues.buyer_company_name = 'Escribe la razón social de la empresa.';
  if (companyName !== null && companyName.length > 200) issues.buyer_company_name = 'La razón social es demasiado larga.';

  const value: Buyer = { documentType: type, documentNumber, companyName };
  return { issues, value };
};

export const checkoutSessionSchema = z.object({
  program: z
    .string('Falta el programa a pagar.')
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9-]{2,60}$/, 'El programa no es valido.')),
  currency: z
    .string('Falta la moneda.')
    .transform((value) => value.trim().toUpperCase())
    .pipe(z.enum(CURRENCIES, 'La moneda no es valida.')),
  full_name: nameField,
  email: emailField,
  country_code: countryCodeField,
  phone: phoneField,
  referral_source: z.preprocess((value) => (value === '' ? undefined : value), referralSourceField.optional()),
  'cf-turnstile-response': turnstileTokenField,
  invoice_requested: z.unknown().optional(),
  buyer_document_type: z.unknown().optional(),
  buyer_document_number: z.unknown().optional(),
  buyer_company_name: z.unknown().optional(),
}).transform(({ invoice_requested, buyer_document_type, buyer_document_number, buyer_company_name, ...rest }, ctx) => {
  if (!INVOICE_REQUESTED.has(invoice_requested)) return { ...rest, buyer: null };

  const buyer = parseBuyer(buyer_document_type, buyer_document_number, buyer_company_name);
  for (const [field, message] of Object.entries(buyer.issues)) ctx.addIssue({ code: 'custom', path: [field], message });
  return { ...rest, buyer: buyer.value };
});

export type CheckoutSessionInput = z.infer<typeof checkoutSessionSchema>;

export const checkoutResumeSchema = z.object({
  order_id: z
    .string('Falta el identificador de la compra.')
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,60}$/, 'El identificador de la compra no es valido.'),
});

export type CheckoutResumeInput = z.infer<typeof checkoutResumeSchema>;
