export interface SubmitConditions {
  submitting: boolean;
  turnstileOk: boolean;
  consentsOk: boolean;
}

export const submitDisabled = (kind: string, { submitting, turnstileOk, consentsOk }: SubmitConditions): boolean =>
  submitting || !turnstileOk || (kind !== 'checkout' && !consentsOk);
