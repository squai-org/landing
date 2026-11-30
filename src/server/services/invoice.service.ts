import { DEFAULT_PAYMENT_MEANS, dianIssuer, invoicePaymentMeans, invoicePolling, invoiceRetry } from '../../config/dian';
import type { Currency } from '../../config/checkout';
import {
  buildElectronicDocument,
  createDianClient,
  DianConfigError,
  parseDianConfig,
  type DianClient,
  type DianConfig,
  type DianDocumentStatus,
  type ExchangeRate,
  type InvoiceBuyer,
} from '../dian';
import { publishEvent, type InvoiceStatus } from '../lib/events';
import { fetchTrm } from '../lib/trm';
import {
  claimDocument,
  claimStuckDocuments,
  findDocument,
  findDocumentsToRetry,
  recordDocumentState,
  type ElectronicDocumentRecord,
} from '../repositories/electronic-document.repository';
import { findOrderByOrderId } from '../repositories/order.repository';
import { findProgram } from '../repositories/program.repository';
import type { Env } from '../types';
import { sendInvoiceEmail } from './email.service';

export type Invoicing =
  | { mode: 'off' }
  | { mode: 'invalid'; detail: string }
  | { mode: 'on'; config: DianConfig };

const COLOMBIA_OFFSET_MS = -5 * 60 * 60 * 1000;

const colombiaDate = (instant: Date) => new Date(instant.getTime() + COLOMBIA_OFFSET_MS).toISOString().slice(0, 10);

export const invoicingMode = (env: Env, now: Date): Invoicing => {
  if (!env.DIAN_CONFIG) return { mode: 'off' };

  let config: DianConfig;
  try {
    config = parseDianConfig(env.DIAN_CONFIG);
  } catch (error) {
    if (error instanceof DianConfigError) return { mode: 'invalid', detail: error.message };
    throw error;
  }

  const { resolution } = config;
  const today = colombiaDate(now);
  if (resolution.from > resolution.to) return { mode: 'invalid', detail: 'Rango de la resolucion invertido' };
  if (today < resolution.validFrom || today > resolution.validTo) {
    return { mode: 'invalid', detail: 'Resolucion fuera de vigencia' };
  }

  return { mode: 'on', config };
};

const prefixedNumberOf = (document: Pick<ElectronicDocumentRecord, 'prefix' | 'number'>) => `${document.prefix}${document.number}`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Error desconocido');

interface Outcome {
  status: InvoiceStatus;
  cufe: string | null;
  trackId: string | null;
  statusCode: string | null;
  errors: string[];
}

const settled = (status: DianDocumentStatus): Pick<Outcome, 'status' | 'statusCode' | 'errors'> => ({
  status: status.state === 'processing' ? 'sent' : status.state,
  statusCode: status.statusCode || null,
  errors: status.errors,
});

const pollTestSet = async (dian: DianClient, trackId: string) => {
  for (let poll = 0; poll < invoicePolling.attempts; poll += 1) {
    await wait(invoicePolling.intervalMs);
    const [status] = await dian.getStatusZip(trackId);
    if (status && status.state !== 'processing') return settled(status);
  }
  return { status: 'sent' as const, statusCode: null, errors: [] };
};

interface Sale {
  amount: number;
  currency: Currency;
  item: { code: string; description: string };
  paymentMeansCode: string;
  buyer?: InvoiceBuyer;
}

const priceInCop = async (sale: Sale, issuedAt: Date): Promise<{ total: number; exchangeRate?: ExchangeRate }> => {
  if (sale.currency === 'COP') return { total: sale.amount };
  const trm = await fetchTrm(colombiaDate(issuedAt));
  const totalCents = Math.round((Math.round(sale.amount * 100) * Math.round(trm.rate * 100)) / 100);
  return { total: totalCents / 100, exchangeRate: { targetCurrency: sale.currency, rate: trm.rate, date: trm.date } };
};

const transmit = async (
  env: Env,
  config: DianConfig,
  document: ElectronicDocumentRecord,
  sale: Sale,
  outcome: Outcome,
): Promise<void> => {
  const certificate = env.DIAN_CERTIFICATE;
  const softwarePin = env.DIAN_SOFTWARE_PIN;
  if (!certificate || !softwarePin) {
    outcome.errors = ['Faltan DIAN_CERTIFICATE o DIAN_SOFTWARE_PIN'];
    return;
  }

  const dian = createDianClient({ url: config.url, certificate });

  if (document.cufe) {
    const known = await dian.getStatus(document.cufe);
    if (known.state !== 'processing') {
      Object.assign(outcome, settled(known));
      return;
    }
  }

  const issuedAt = new Date(document.issuedAt);
  const pricing = await priceInCop(sale, issuedAt);
  const built = await buildElectronicDocument(
    {
      environment: config.environment,
      consecutive: document.number,
      issuedAt,
      fileSequence: document.number,
      resolution: config.resolution,
      issuer: {
        name: dianIssuer.name,
        nit: dianIssuer.nit,
        dv: dianIssuer.dv,
        taxLevelCode: dianIssuer.taxLevelCode,
        address: { ...dianIssuer.location, line: config.issuerAddress },
      },
      item: sale.item,
      total: pricing.total,
      exchangeRate: pricing.exchangeRate,
      paymentMeansCode: sale.paymentMeansCode,
      buyer: sale.buyer,
    },
    { certificate, softwareId: config.softwareId, softwarePin },
  );
  outcome.cufe = built.cufe;

  const file = { fileName: built.zipFileName, content: built.zip };

  if (!config.testSetId) {
    Object.assign(outcome, settled(await dian.sendBillSync(file)));
    return;
  }

  const submission = await dian.sendTestSetAsync({ ...file, testSetId: config.testSetId });
  if (!submission.trackId) {
    outcome.errors = submission.errors;
    if (submission.errors.length > 0) outcome.status = 'rejected';
    return;
  }
  outcome.trackId = submission.trackId;
  outcome.status = 'sent';
  Object.assign(outcome, await pollTestSet(dian, submission.trackId));
};

const MASKED_BUYER_DOCUMENT = '[documento del comprador]';

const maskBuyerDocument = (errors: string[], buyer: InvoiceBuyer | undefined): string[] =>
  buyer ? errors.map((error) => error.split(buyer.documentNumber).join(MASKED_BUYER_DOCUMENT)) : errors;

const attemptDocument = async (
  env: Env,
  config: DianConfig,
  document: ElectronicDocumentRecord,
  sale: Sale,
): Promise<void> => {
  const started = Date.now();
  const outcome: Outcome = { status: document.status, cufe: document.cufe, trackId: document.trackId, statusCode: null, errors: [] };

  try {
    await transmit(env, config, document, sale, outcome);
  } catch (error) {
    outcome.errors = [...outcome.errors, errorMessage(error)];
  }
  outcome.errors = maskBuyerDocument(outcome.errors, sale.buyer);

  await recordDocumentState(env.DB, document.id, { ...outcome, countsAttempt: true }, new Date());

  const number = prefixedNumberOf(document);
  publishEvent({
    event: 'invoice.attempt',
    orderId: document.orderId,
    number,
    cufe: outcome.cufe,
    trackId: outcome.trackId,
    attempt: document.attempts + 1,
    durationMs: Date.now() - started,
    status: outcome.status,
    statusCode: outcome.statusCode,
    errors: outcome.errors,
  });

  if (outcome.status === 'rejected') {
    publishEvent({
      event: 'invoice.alert',
      reason: 'rejected',
      orderId: document.orderId,
      number,
      cufe: outcome.cufe,
      errors: outcome.errors,
    });
  }

  if (outcome.status === 'accepted') await sendInvoiceEmail(env, document.orderId, new Date());
};

type InvoicedOrder = NonNullable<Awaited<ReturnType<typeof findOrderByOrderId>>>;

const saleOf = async (env: Env, order: InvoicedOrder): Promise<Sale> => {
  const program = await findProgram(env.DB, order.programCode);
  return {
    amount: order.amount,
    currency: order.currency,
    item: { code: order.programCode, description: program?.description ?? order.programCode },
    paymentMeansCode: (order.paymentMethod && invoicePaymentMeans[order.paymentMethod]) || DEFAULT_PAYMENT_MEANS,
    buyer: order.buyer ? { ...order.buyer, name: order.fullName, email: order.email } : undefined,
  };
};

export const invoiceApprovedOrder = async (env: Env, orderId: string, now: Date): Promise<void> => {
  const invoicing = invoicingMode(env, now);
  if (invoicing.mode === 'off') {
    publishEvent({ event: 'invoice.skipped', reason: 'no_config', orderId });
    return;
  }
  if (invoicing.mode === 'invalid') {
    publishEvent({ event: 'invoice.alert', reason: 'resolution_invalid', orderId, detail: invoicing.detail });
    return;
  }

  const order = await findOrderByOrderId(env.DB, orderId);
  if (!order || order.status !== 'approved') return;

  const { config } = invoicing;
  const document = await claimDocument(env.DB, {
    orderId,
    kind: 'invoice',
    prefix: config.resolution.prefix,
    from: config.resolution.from,
    to: config.resolution.to,
    issuedAt: now,
  });
  if (!document) {
    publishEvent({ event: 'invoice.alert', reason: 'resolution_invalid', orderId, detail: 'Resolucion agotada' });
    return;
  }
  if (document.status !== 'pending') return;

  await attemptDocument(env, config, document, await saleOf(env, order));
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const retryDocuments = async (env: Env, now: Date): Promise<void> => {
  const invoicing = invoicingMode(env, now);
  if (invoicing.mode !== 'on') return;

  const { config } = invoicing;
  const candidates = await findDocumentsToRetry(env.DB, {
    prefix: config.resolution.prefix,
    untouchedSince: new Date(now.getTime() - invoiceRetry.graceMinutes * MINUTE_MS),
    limit: invoiceRetry.batch,
  });

  for (const document of candidates) {
    try {
      const order = await findOrderByOrderId(env.DB, document.orderId);
      if (order?.status !== 'approved') continue;

      await attemptDocument(env, config, document, await saleOf(env, order));
    } catch (error) {
      publishEvent({ event: 'invoice.failure', stage: 'retry', orderId: document.orderId, detail: errorMessage(error) });
    }
  }
};

const alertStuckDocuments = async (env: Env, now: Date): Promise<void> => {
  const stuck = await claimStuckDocuments(env.DB, new Date(now.getTime() - invoiceRetry.stuckAfterHours * HOUR_MS), now);

  for (const document of stuck) {
    publishEvent({
      event: 'invoice.alert',
      reason: 'stuck',
      orderId: document.orderId,
      number: prefixedNumberOf(document),
      cufe: document.cufe,
      detail: `Documento ${document.kind} en estado ${document.status} desde hace mas de ${invoiceRetry.stuckAfterHours} h`,
    });
  }
};

export const retryInvoices = async (env: Env, now: Date): Promise<void> => {
  await retryDocuments(env, now);
  await alertStuckDocuments(env, now);
};

export const alertVoidedInvoice = async (env: Env, orderId: string): Promise<void> => {
  const invoice = await findDocument(env.DB, orderId, 'invoice');
  if (!invoice) return;

  publishEvent({
    event: 'invoice.alert',
    reason: 'voided_invoiced',
    orderId,
    number: prefixedNumberOf(invoice),
    cufe: invoice.cufe,
    detail: `Bold anulo una venta con factura en estado ${invoice.status}; emitir la nota credito a mano`,
  });
};
