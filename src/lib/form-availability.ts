export interface SubmitConditions {
  submitting: boolean;
  turnstileOk: boolean;
  consentsOk: boolean;
  requiresConsents: boolean;
}

export const submitDisabled = ({ submitting, turnstileOk, consentsOk, requiresConsents }: SubmitConditions): boolean =>
  submitting || !turnstileOk || (requiresConsents && !consentsOk);
