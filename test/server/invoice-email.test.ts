import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/server/index';
import { invoiceAttachmentTimeout, invoicePolling } from '../../src/config/dian';
import { email } from '../../src/config/email';
import { APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, TEST_IDENTITY_KEY, TEST_SECRET_KEY } from '../fixtures/bold';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';
import { loggedEvents } from '../fixtures/events';

const HAB_URL = 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc';
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const WCF_NS = 'http://wcf.dian.colombia';
const CONFIRMATION_TEMPLATE = 4242;
const INVOICE_TEMPLATE = 4343;
const APPLICATION_RESPONSE = `<?xml version="1.0" encoding="utf-8"?><ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:IssueDate>2026-11-27</cbc:IssueDate><cbc:IssueTime>10:16:02-05:00</cbc:IssueTime><cbc:ResponseCode>02</cbc:ResponseCode></ApplicationResponse>`;

const bindings = {
  ...env,
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  BREVO_API_KEY: 'test_brevo_key',
  DIAN_SOFTWARE_PIN: 'pin-secreto-75315',
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_CONFIG: JSON.stringify({
    url: HAB_URL,
    softwareId: 'software-de-prueba',
    testSetId: '11111111-2222-3333-4444-555555555555',
    issuerAddress: 'Calle Falsa 123',
    resolution: {
      number: '18760000001',
      prefix: 'SETP',
      from: 990000000,
      to: 995000000,
      validFrom: '2019-01-19',
      validTo: '2030-01-19',
      technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
    },
  }),
};

const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

const inflate = async (bytes: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(),
  );

const unzip = async (zip: Uint8Array) => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const entries: { name: string; bytes: Uint8Array }[] = [];
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const dataStart = offset + 30 + nameLength;
    entries.push({
      name: new TextDecoder().decode(zip.subarray(offset + 30, dataStart)),
      bytes: await inflate(zip.subarray(dataStart, dataStart + compressedSize)),
    });
    offset = dataStart + compressedSize;
  }
  return entries;
};

const envelope = (method: string, inner: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const processing = `<b:ErrorMessage/><b:IsValid>false</b:IsValid><b:StatusCode>98</b:StatusCode><b:StatusDescription>En proceso de validacion</b:StatusDescription>`;

const accepted = `<b:ErrorMessage/><b:IsValid>true</b:IsValid><b:StatusCode>00</b:StatusCode><b:StatusDescription>Procesado Correctamente.</b:StatusDescription><b:XmlBase64Bytes>${base64(new TextEncoder().encode(APPLICATION_RESPONSE))}</b:XmlBase64Bytes>`;

const soapMethod = (init: RequestInit | undefined) =>
  /action="[^"]*\/(\w+)"/.exec(new Headers(init?.headers).get('content-type') ?? '')?.[1] ?? '';

interface Outbound {
  holdDianUntilConfirmation?: boolean;
  brevo?: (message: BrevoMessage, sent: BrevoMessage[]) => Response;
  invoiceXmlMissing?: boolean;
  dianProcessingInline?: boolean;
  invoiceXmlHangsOnce?: boolean;
}

interface BrevoMessage {
  templateId: number;
  tags: string[];
  params: Record<string, string>;
  attachment?: { name: string; content: string }[];
}

const brevoOk = () => new Response(JSON.stringify({ messageId: '<id@brevo>' }), { status: 201 });
const brevoDown = () => new Response(JSON.stringify({ code: 'internal_error', message: 'Service unavailable' }), { status: 503 });

const mockOutbound = (options: Outbound = {}) => {
  const brevo: BrevoMessage[] = [];
  let sentInvoiceXml = '';
  let invoiceXmlHung = false;
  let releaseDian = () => {};
  const dianGate = options.holdDianUntilConfirmation
    ? new Promise<void>((resolve) => {
        releaseDian = resolve;
      })
    : Promise.resolve();

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === BREVO_URL) {
      const message = JSON.parse(String(init?.body)) as BrevoMessage;
      brevo.push(message);
      if (message.tags.includes('confirmation')) releaseDian();
      return (options.brevo ?? brevoOk)(message, brevo);
    }
    if (url === HAB_URL) {
      const method = soapMethod(init);
      const body = String(init?.body);
      if (method === 'SendTestSetAsync') {
        await dianGate;
        const zip = fromBase64(/<wcf:contentFile>([^<]+)</.exec(body)?.[1] ?? '');
        const [file] = await unzip(zip);
        sentInvoiceXml = new TextDecoder().decode(file?.bytes);
        return new Response(envelope(method, '<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key-1</b:ZipKey>'));
      }
      if (method === 'GetStatusZip') {
        const state = options.dianProcessingInline ? processing : accepted;
        return new Response(envelope(method, `<b:DianResponse>${state}</b:DianResponse>`));
      }
      if (method === 'GetStatus') return new Response(envelope(method, accepted));
      if (method === 'GetXmlByDocumentKey' && options.invoiceXmlHangsOnce && !invoiceXmlHung) {
        invoiceXmlHung = true;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      }
      if (method === 'GetXmlByDocumentKey') {
        return new Response(
          envelope(
            method,
            options.invoiceXmlMissing
              ? '<b:Code>205</b:Code><b:Message>XML no encontrado</b:Message>'
              : `<b:Code>100</b:Code><b:Message>Accion completada OK</b:Message><b:XmlBytesBase64>${base64(new TextEncoder().encode(sentInvoiceXml))}</b:XmlBytesBase64>`,
          ),
        );
      }
      throw new Error(`Metodo DIAN inesperado: ${method}`);
    }
    throw new Error(`Peticion inesperada: ${url}`);
  });

  return { brevo, invoiceXml: () => sentInvoiceXml };
};

const postWebhook = async () => {
  const ctx = createExecutionContext();
  const res = await worker.request(
    'https://squai.io/api/checkout/webhook',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bold-signature': APPROVED_SALE_SIGNATURE },
      body: APPROVED_SALE_BODY,
    },
    bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
};

const runCron = async () => {
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime: new Date(), cron: '*/5 * * * *' }), bindings, ctx);
  await waitOnExecutionContext(ctx);
};

const emailRows = async () =>
  (
    await env.DB.prepare(
      'SELECT kind, template_id, status, attempts, includes_invoice FROM email_messages ORDER BY id',
    ).all<Record<string, unknown>>()
  ).results;

const delivered = (brevo: BrevoMessage[], status: number[]) => brevo.filter((_, index) => status[index] === 201);

const attachmentEntries = async (message: BrevoMessage | undefined) => {
  const [file] = message?.attachment ?? [];
  return { name: file?.name, entries: await unzip(fromBase64(file?.content ?? '')) };
};

const templates = { ...email.templates };
const pollingDefaults = { ...invoicePolling };
const timeoutDefaults = { ...invoiceAttachmentTimeout };
beforeAll(() => {
  email.templates.confirmation = CONFIRMATION_TEMPLATE;
  email.templates.invoice = INVOICE_TEMPLATE;
  invoicePolling.intervalMs = 0;
  invoiceAttachmentTimeout.confirmationMs = 50;
});
afterAll(() => {
  Object.assign(email.templates, templates);
  Object.assign(invoicePolling, pollingDefaults);
  Object.assign(invoiceAttachmentTimeout, timeoutDefaults);
});

beforeEach(async () => {
  for (const table of ['electronic_documents', 'document_sequences', 'email_messages', 'bold_transactions', 'orders', 'customers']) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }
  const customer = await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES ('ana@empresa.co', 'Ana Maria Rios', '+57', '3205551234', '+573205551234') RETURNING id`,
  ).first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
     VALUES ('SQUAI-ONE-TEST', ?, 'squai-one', 399000, 'COP', 'vat-19')`,
  )
    .bind(customer?.id)
    .run();
});

afterEach(() => vi.restoreAllMocks());

describe('factura adjunta en la confirmacion', () => {
  it('si la factura no esta lista, la confirmacion sale sin adjunto y la factura llega en un segundo correo', async () => {
    const outbound = mockOutbound({ holdDianUntilConfirmation: true });

    await postWebhook();

    expect(outbound.brevo.map((message) => [message.templateId, message.tags])).toEqual([
      [CONFIRMATION_TEMPLATE, ['confirmation']],
      [INVOICE_TEMPLATE, ['invoice']],
    ]);
    const [confirmation, invoice] = outbound.brevo;
    expect(confirmation?.attachment).toBeUndefined();
    expect(invoice?.params).toMatchObject({ FIRST_NAME: 'Ana', ORDER_ID: 'SQUAI-ONE-TEST', INVOICE_NUMBER: 'SETP990000000' });
    const { name, entries } = await attachmentEntries(invoice);
    expect(name).toMatch(/^z0902071792000\d{2}[0-9a-f]{8}\.zip$/);
    expect(entries.map((entry) => entry.name.slice(-4)).sort()).toEqual(['.pdf', '.xml']);
    const attachedDocument = new TextDecoder().decode(entries.find((entry) => entry.name.endsWith('.xml'))?.bytes);
    expect(attachedDocument).toContain('<cbc:ParentDocumentID>SETP990000000</cbc:ParentDocumentID>');
    expect(attachedDocument).toContain('ApplicationResponse');
    expect(await emailRows()).toEqual([
      { kind: 'confirmation', template_id: CONFIRMATION_TEMPLATE, status: 'sent', attempts: 1, includes_invoice: 0 },
      { kind: 'invoice', template_id: INVOICE_TEMPLATE, status: 'sent', attempts: 1, includes_invoice: 0 },
    ]);
  });

  it('nunca envia la factura dos veces aunque el webhook llegue de nuevo y el cron corra', async () => {
    const outbound = mockOutbound({ holdDianUntilConfirmation: true });

    await postWebhook();
    await postWebhook();
    await Promise.all([runCron(), runCron()]);

    expect(outbound.brevo.map((message) => message.tags[0])).toEqual(['confirmation', 'invoice']);
  });

  it('si la factura ya esta aceptada cuando sale la confirmacion, envia un solo correo con el adjunto', async () => {
    const status: number[] = [];
    const outbound = mockOutbound({
      brevo: (_message, sent) => {
        const response = sent.length === 1 ? brevoDown() : brevoOk();
        status.push(response.status);
        return response;
      },
    });

    await postWebhook();
    await runCron();

    const sent = delivered(outbound.brevo, status);
    expect(sent.map((message) => message.tags[0])).toEqual(['confirmation']);
    const { entries } = await attachmentEntries(sent[0]);
    expect(entries).toHaveLength(2);
    expect(await emailRows()).toEqual([
      { kind: 'confirmation', template_id: CONFIRMATION_TEMPLATE, status: 'sent', attempts: 2, includes_invoice: 1 },
    ]);
  });

  it('el cron reintenta el correo de la factura que Brevo no envio', async () => {
    const outbound = mockOutbound({
      holdDianUntilConfirmation: true,
      brevo: (message, sent) =>
        message.tags.includes('invoice') && sent.filter((item) => item.tags.includes('invoice')).length === 1
          ? brevoDown()
          : brevoOk(),
    });

    await postWebhook();
    expect(await emailRows()).toMatchObject([{ kind: 'confirmation', status: 'sent' }, { kind: 'invoice', status: 'failed' }]);

    await runCron();
    await runCron();

    expect(outbound.brevo.map((message) => message.tags[0])).toEqual(['confirmation', 'invoice', 'invoice']);
    expect(outbound.brevo[2]?.attachment).toHaveLength(1);
    expect(await emailRows()).toMatchObject([
      { kind: 'confirmation', status: 'sent' },
      { kind: 'invoice', status: 'sent', attempts: 2 },
    ]);
  });

  it('si la DIAN acepta la factura en un reintento del cron, la factura llega en un segundo correo', async () => {
    const outbound = mockOutbound({ dianProcessingInline: true });

    await postWebhook();
    expect(outbound.brevo.map((message) => [message.tags[0], message.attachment])).toEqual([['confirmation', undefined]]);

    await env.DB.prepare(`UPDATE electronic_documents SET updated_at = '2026-01-01T00:00:00.000Z'`).run();
    await runCron();

    expect(outbound.brevo.map((message) => message.tags[0])).toEqual(['confirmation', 'invoice']);
    expect(outbound.brevo[1]?.attachment).toHaveLength(1);
    expect(await emailRows()).toMatchObject([
      { kind: 'confirmation', status: 'sent', includes_invoice: 0 },
      { kind: 'invoice', status: 'sent', attempts: 1 },
    ]);
  });

  it('si la DIAN no entrega la factura, la confirmacion sale igual sin adjunto', async () => {
    const status: number[] = [];
    const outbound = mockOutbound({
      invoiceXmlMissing: true,
      brevo: (_message, sent) => {
        const response = sent.length === 1 ? brevoDown() : brevoOk();
        status.push(response.status);
        return response;
      },
    });

    await postWebhook();
    await runCron();

    const sent = delivered(outbound.brevo, status);
    expect(sent.map((message) => [message.tags[0], message.attachment])).toEqual([['confirmation', undefined]]);
    expect(await emailRows()).toMatchObject([
      { kind: 'confirmation', status: 'sent', includes_invoice: 0 },
      { kind: 'invoice', status: 'failed' },
    ]);
  });

  it('si la DIAN tarda en entregar la factura, la confirmacion sale sin adjunto y la factura llega en un segundo correo', async () => {
    const status: number[] = [];
    const outbound = mockOutbound({
      invoiceXmlHangsOnce: true,
      brevo: (_message, sent) => {
        const response = sent.length === 1 ? brevoDown() : brevoOk();
        status.push(response.status);
        return response;
      },
    });

    await postWebhook();
    await runCron();

    const sent = delivered(outbound.brevo, status);
    expect(sent.map((message) => [message.tags[0], message.attachment?.length])).toEqual([
      ['confirmation', undefined],
      ['invoice', 1],
    ]);
    expect(await emailRows()).toMatchObject([
      { kind: 'confirmation', status: 'sent', includes_invoice: 0 },
      { kind: 'invoice', status: 'sent' },
    ]);
  });

  it('una falla al armar la factura se publica como evento de facturacion y no como console.error', async () => {
    mockOutbound({ holdDianUntilConfirmation: true, invoiceXmlMissing: true });
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');

    await postWebhook();

    expect(loggedEvents(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.failure', stage: 'attachment', orderId: 'SQUAI-ONE-TEST', detail: expect.stringContaining('XML no encontrado') }),
    );
    expect(error).not.toHaveBeenCalled();
  });
});

describe('sin plantilla de factura publicada', () => {
  it('la confirmacion sale sin adjunto y el segundo correo se omite sin registrar errores', async () => {
    email.templates.invoice = null;
    try {
      const outbound = mockOutbound({ holdDianUntilConfirmation: true });
      const error = vi.spyOn(console, 'error');

      await postWebhook();
      await runCron();

      expect(outbound.brevo.map((message) => message.tags[0])).toEqual(['confirmation']);
      expect(error).not.toHaveBeenCalled();
    } finally {
      email.templates.invoice = INVOICE_TEMPLATE;
    }
  });
});
