import { fillTemplate } from './template';

export type Amounts = Partial<Record<string, number>>;

interface OfferTemplates {
  discountLabel: string;
  deadlineLabel: string;
}

interface SignedAmount {
  amount: number;
  currency: string;
}

export const discountedReference = (reference: Amounts, current: Amounts, currency: string): number | undefined => {
  const listed = reference[currency];
  const charged = current[currency];
  return listed !== undefined && charged !== undefined && charged < listed ? listed : undefined;
};

const VAT_CURRENCY = 'COP';

export const includesVat = (currency: string): boolean => currency === VAT_CURRENCY;

export const formatAmount = (amount: number): string => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(amount)}`;

export const formatPrice = (amount: number, currency: string): string => `${formatAmount(amount)} ${currency}`;

export const offerText = (templates: OfferTemplates, offer: { percent?: number; deadline?: string }): string => {
  const discount = offer.percent ? fillTemplate(templates.discountLabel, { percent: String(offer.percent) }) : '';
  const deadline = offer.deadline ? fillTemplate(templates.deadlineLabel, { date: offer.deadline }) : '';
  return [discount, deadline].filter(Boolean).join(' ');
};

export const heroChipText = (input: { prices: Amounts; reference: Amounts; currency: string; offer: string }): string | undefined => {
  const charged = input.prices[input.currency];
  if (charged === undefined) return undefined;
  const price = formatPrice(charged, input.currency);
  const discounted = discountedReference(input.reference, input.prices, input.currency) !== undefined;
  return discounted && input.offer ? `${input.offer} ${price}` : price;
};

export const withSignedAmount = (prices: Amounts, signed: SignedAmount): Amounts => ({ ...prices, [signed.currency]: signed.amount });

export const submitLabel = (label: string, prices: Amounts, currency: string, signed?: SignedAmount): string => {
  const amount = signed?.amount ?? prices[currency];
  return amount === undefined ? label : `${label} ${formatPrice(amount, signed?.currency ?? currency)}`;
};
