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

export interface InvoiceDeferredEvent {
  event: 'invoice.deferred';
  orderId: string;
  number: string;
  reason: string;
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

export type BillingEvent = InvoiceAttemptEvent | InvoiceDeferredEvent | InvoiceAlertEvent;

export const publishEvent = (event: BillingEvent): void => {
  console.log(JSON.stringify({ ...event, at: new Date().toISOString() }));
};
