export const BUYER_DOCUMENT_TYPES = ['cc', 'ce', 'nit', 'passport', 'foreign_id', 'foreign_nit'] as const;

export type BuyerDocumentType = (typeof BUYER_DOCUMENT_TYPES)[number];

export interface Buyer {
  documentType: BuyerDocumentType;
  documentNumber: string;
  companyName: string | null;
}

interface BuyerDocumentRule {
  dianCode: string;
  legalEntity: boolean;
  foreign: boolean;
}

export const buyerDocumentRules: Record<BuyerDocumentType, BuyerDocumentRule> = {
  cc: { dianCode: '13', legalEntity: false, foreign: false },
  ce: { dianCode: '22', legalEntity: false, foreign: false },
  nit: { dianCode: '31', legalEntity: true, foreign: false },
  passport: { dianCode: '41', legalEntity: false, foreign: true },
  foreign_id: { dianCode: '42', legalEntity: false, foreign: true },
  foreign_nit: { dianCode: '50', legalEntity: true, foreign: true },
};

const NIT_WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

export const nitCheckDigit = (nit: string): string => {
  const digits = [...nit].reverse().map(Number);
  const remainder = digits.reduce((sum, digit, index) => sum + digit * (NIT_WEIGHTS[index] ?? 0), 0) % 11;
  return String(remainder > 1 ? 11 - remainder : remainder);
};
