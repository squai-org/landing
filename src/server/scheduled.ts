import { retryConfirmations, retryInvoiceEmails, sendRecoveries } from './services/email.service';
import { retryInvoices } from './services/invoice.service';
import type { Env } from './types';

export const scheduled: ExportedHandlerScheduledHandler<Env> = async (controller, env) => {
  const now = new Date(controller.scheduledTime);

  await retryConfirmations(env, now);
  await retryInvoiceEmails(env, now);
  await sendRecoveries(env, now);
  await retryInvoices(env, now);
};
