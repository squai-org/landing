import { sha384Hex } from './crypto.ts';

export interface DocumentKeyFields {
  number: string;
  issueDate: string;
  issueTime: string;
  lineExtensionAmount: string;
  taxAmounts: { iva: string; inc: string; ica: string };
  payableAmount: string;
  issuerNit: string;
  buyerId: string;
  secret: string;
  profileExecutionId: string;
}

export const computeDocumentKey = (fields: DocumentKeyFields): Promise<string> =>
  sha384Hex(
    [
      fields.number,
      fields.issueDate,
      fields.issueTime,
      fields.lineExtensionAmount,
      '01',
      fields.taxAmounts.iva,
      '04',
      fields.taxAmounts.inc,
      '03',
      fields.taxAmounts.ica,
      fields.payableAmount,
      fields.issuerNit,
      fields.buyerId,
      fields.secret,
      fields.profileExecutionId,
    ].join(''),
  );

export const computeSoftwareSecurityCode = (softwareId: string, pin: string, number: string): Promise<string> =>
  sha384Hex(`${softwareId}${pin}${number}`);
