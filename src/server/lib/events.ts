export type InvoiceAlertReason = 'resolution_invalid' | 'rejected' | 'stuck' | 'voided_invoiced';

export type InvoiceStatus = 'pending' | 'sent' | 'accepted' | 'rejected';

export interface InvoiceAttemptEvent {
  event: 'invoice.attempt';
  orderId: string;
  number: string;
  cufe: string | null;
  trackId: string | null;
  attempt: number;
  durationMs: number;
  status: InvoiceStatus;
  statusCode: string | null;
  errors: string[];
}

export interface InvoiceAlertEvent {
  event: 'invoice.alert';
  reason: InvoiceAlertReason;
  orderId: string;
  number?: string;
  cufe?: string | null;
  detail?: string;
  errors?: string[];
}

export type InvoiceFailureStage = 'retry' | 'attachment' | 'email';

export interface InvoiceFailureEvent {
  event: 'invoice.failure';
  stage: InvoiceFailureStage;
  orderId: string;
  detail: string;
}

export interface InvoiceSkippedEvent {
  event: 'invoice.skipped';
  reason: 'no_config';
  orderId: string;
}

export type BillingEvent = InvoiceAttemptEvent | InvoiceAlertEvent | InvoiceFailureEvent | InvoiceSkippedEvent;

export const publishEvent = (event: BillingEvent): void => {
  console.log({ ...event, at: new Date().toISOString() });
};
