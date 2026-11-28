import { parseArgs } from 'node:util';
import { dianIssuer } from '../src/config/dian.ts';
import {
  BUYER_DOCUMENT_TYPES,
  buildCreditNote,
  buildDebitNote,
  buildElectronicDocument,
  createDianClient,
  parseDianConfig,
} from '../src/server/dian/index.ts';

const SET = { invoices: 30, creditNotes: 10, debitNotes: 10 };

const USAGE = [
  'Uso:',
  '  node scripts/dian-documents.mjs factura --consecutive <numero SETP> [--total <COP>]',
  '  node scripts/dian-documents.mjs set --invoice-from <primer numero SETP del bloque> --note-from <primer numero de nota>',
  '      [--credit-prefix NC] [--debit-prefix ND] [--total <COP>]',
  '  node scripts/dian-documents.mjs nota-credito --consecutive <numero de la nota> --invoice-number <numero de la factura>',
  '      --invoice-cufe <CUFE> --invoice-date <AAAA-MM-DD> --total <COP de la factura> [--prefix NC] [--reason <texto>]',
  '      [--buyer-type <cc|ce|nit|passport|foreign_id|foreign_nit> --buyer-number <documento> --buyer-name <nombre>',
  '       --buyer-email <correo> [--buyer-company <razon social, solo nit>]] [--currency USD --trm <TRM de la factura>]',
  'Opciones comunes: [--poll-ms <ms>] [--max-polls <n>]',
].join('\n');

const OPTIONS = {
  consecutive: { type: 'string' },
  total: { type: 'string', default: '10000' },
  'invoice-from': { type: 'string' },
  'note-from': { type: 'string' },
  'credit-prefix': { type: 'string', default: 'NC' },
  'debit-prefix': { type: 'string', default: 'ND' },
  prefix: { type: 'string', default: 'NC' },
  'invoice-number': { type: 'string' },
  'invoice-cufe': { type: 'string' },
  'invoice-date': { type: 'string' },
  reason: { type: 'string', default: 'Anulacion de la factura electronica por reverso de la venta' },
  'buyer-type': { type: 'string' },
  'buyer-number': { type: 'string' },
  'buyer-name': { type: 'string' },
  'buyer-email': { type: 'string' },
  'buyer-company': { type: 'string' },
  currency: { type: 'string', default: 'COP' },
  trm: { type: 'string' },
  'poll-ms': { type: 'string', default: '5000' },
  'max-polls': { type: 'string', default: '60' },
};

const requiredEnv = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
};

const required = (values, name) => {
  const value = values[name];
  if (!value) throw new Error(`Falta --${name}.\n${USAGE}`);
  return value;
};

const positiveInteger = (name, value) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`--${name} debe ser un entero positivo.\n${USAGE}`);
  return number;
};

const DECIMAL_WITH_CENTS = /^\d+(\.\d{1,2})?$/;

const copAmount = (name, value) => {
  if (!DECIMAL_WITH_CENTS.test(value ?? '') || Number(value) <= 0) {
    throw new Error(`--${name} debe ser un valor en COP mayor que cero, con hasta dos decimales.
${USAGE}`);
  }
  return Number(value);
};

const BUYER_OPTIONS = ['buyer-type', 'buyer-number', 'buyer-name', 'buyer-email', 'buyer-company'];

const buyerFrom = (values) => {
  const documentType = values['buyer-type'];
  if (!documentType) {
    const stray = BUYER_OPTIONS.find((name) => values[name]);
    if (stray) throw new Error(`--${stray} requiere --buyer-type.
${USAGE}`);
    return undefined;
  }
  if (!BUYER_DOCUMENT_TYPES.includes(documentType)) {
    throw new Error(`--buyer-type debe ser uno de ${BUYER_DOCUMENT_TYPES.join(', ')}`);
  }
  if (documentType !== 'nit' && values['buyer-company']) throw new Error('--buyer-company solo aplica con --buyer-type nit');
  return {
    documentType,
    documentNumber: required(values, 'buyer-number'),
    companyName: documentType === 'nit' ? required(values, 'buyer-company') : null,
    name: required(values, 'buyer-name'),
    email: required(values, 'buyer-email'),
  };
};

const exchangeRateFrom = (values, invoiceDate) => {
  if (values.currency === 'COP') {
    if (values.trm) throw new Error('--trm solo aplica con --currency USD');
    return undefined;
  }
  if (values.currency !== 'USD') throw new Error('--currency debe ser COP o USD');
  if (!DECIMAL_WITH_CENTS.test(values.trm ?? '') || Number(values.trm) <= 0) {
    throw new Error('--currency USD exige --trm: la TRM con la que se emitio la factura, con hasta dos decimales');
  }
  return { targetCurrency: 'USD', rate: Number(values.trm), date: invoiceDate };
};

const matching = (name, value, pattern, description) => {
  if (!pattern.test(value)) throw new Error(`--${name} debe ser ${description}`);
  return value;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = (label, value) => console.log(`${label}: ${value}`);

const loadContext = () => {
  const config = parseDianConfig(requiredEnv('DIAN_CONFIG'));
  const certificate = requiredEnv('DIAN_CERTIFICATE');
  return {
    config,
    certificate,
    credentials: { certificate, softwareId: config.softwareId, softwarePin: requiredEnv('DIAN_SOFTWARE_PIN') },
    issuer: {
      name: dianIssuer.name,
      nit: dianIssuer.nit,
      dv: dianIssuer.dv,
      taxLevelCode: dianIssuer.taxLevelCode,
      address: { ...dianIssuer.location, line: config.issuerAddress },
    },
    dian: createDianClient({ url: config.url, certificate }),
  };
};

const requireTestSet = (config) => {
  if (config.environment !== 'test' || !config.testSetId) {
    throw new Error('DIAN_CONFIG no trae testSetId: este modo solo envia a la DIAN de habilitacion');
  }
  return config.testSetId;
};

const documentBase = (context, total, fileSequence) => ({
  environment: context.config.environment,
  issuedAt: new Date(),
  fileSequence,
  issuer: context.issuer,
  item: { code: 'squai-one', description: 'Squai One' },
  total,
  paymentMeansCode: '48',
});

const describeStatus = (status) => `${status.state} [${status.statusCode}] ${status.description} ${status.message}`.trim();

const sendToTestSet = async (context, document) => {
  const submission = await context.dian.sendTestSetAsync({
    fileName: document.zipFileName,
    content: document.zip,
    testSetId: context.config.testSetId,
  });
  return { document, trackId: submission.trackId, errors: submission.errors, status: null };
};

const pollUntilDone = async (context, sent, { pollMs, maxPolls }) => {
  for (let poll = 1; poll <= maxPolls; poll += 1) {
    const pending = sent.filter((item) => item.trackId && (!item.status || item.status.state === 'processing'));
    if (pending.length === 0) return;
    await wait(pollMs);
    for (const item of pending) {
      const [status] = await context.dian.getStatusZip(item.trackId);
      item.status = status ?? null;
    }
    report('Consulta', `${poll}/${maxPolls}, ${pending.length} documentos sin respuesta final`);
  }
};

const stateOf = (item) => (!item.trackId ? 'rejected' : (item.status?.state ?? 'processing'));

const reportItem = (kind, item) => {
  const detail = item.status ? describeStatus(item.status) : stateOf(item);
  report(kind, `${item.document.number} ${item.trackId ?? '(sin trackId)'} ${detail}`);
  for (const error of [...item.errors, ...(item.status?.errors ?? [])]) report('  Error', error);
};

const sendInvoice = async (context, values, timing) => {
  requireTestSet(context.config);
  const consecutive = positiveInteger('consecutive', required(values, 'consecutive'));
  const document = await buildElectronicDocument(
    {
      ...documentBase(context, copAmount('total', values.total), consecutive),
      consecutive,
      resolution: context.config.resolution,
    },
    context.credentials,
  );
  report('Numero', document.number);
  report('CUFE', document.cufe);

  const item = await sendToTestSet(context, document);
  report('trackId', item.trackId ?? '(sin trackId)');
  for (const error of item.errors) report('Error', error);
  if (!item.trackId) return 1;

  await pollUntilDone(context, [item], timing);
  if (!item.status || item.status.state === 'processing') {
    report('Estado', 'processing: la DIAN no respondio a tiempo; consulte de nuevo el trackId');
    return 1;
  }
  report('Estado', describeStatus(item.status));
  for (const error of item.status.errors) report('Error', error);
  return item.status.state === 'accepted' ? 0 : 1;
};

const invoiceBlock = (resolution, values) => {
  const from = positiveInteger('invoice-from', required(values, 'invoice-from'));
  const to = from + SET.invoices - 1;
  const midpoint = Math.ceil((resolution.from + resolution.to) / 2);
  if (from < midpoint || to > resolution.to) {
    throw new Error(
      `--invoice-from debe dejar las ${SET.invoices} facturas dentro de ${resolution.prefix}${midpoint}..${resolution.prefix}${resolution.to}: el Worker numera desde ${resolution.prefix}${resolution.from} hacia arriba y el set usa la mitad alta del rango`,
    );
  }
  return from;
};

const sendTestSet = async (context, values, timing) => {
  requireTestSet(context.config);
  const { resolution } = context.config;
  const invoiceFrom = invoiceBlock(resolution, values);
  const noteFrom = positiveInteger('note-from', required(values, 'note-from'));
  const total = copAmount('total', values.total);
  report('Bloque de facturas', `${resolution.prefix}${invoiceFrom}..${resolution.prefix}${invoiceFrom + SET.invoices - 1}`);

  const invoices = [];
  for (let index = 0; index < SET.invoices; index += 1) {
    const consecutive = invoiceFrom + index;
    const document = await buildElectronicDocument(
      { ...documentBase(context, total, consecutive), consecutive, resolution },
      context.credentials,
    );
    invoices.push(await sendToTestSet(context, document));
  }
  await pollUntilDone(context, invoices, timing);

  const noteFor = (build, prefix, offset, description) => (index) => {
    const consecutive = noteFrom + index;
    const { number, cufe, issueDate } = invoices[offset + index].document;
    const invoice = { number, cufe, issueDate };
    return build(
      { ...documentBase(context, total, consecutive), consecutive, prefix, invoice, description },
      context.credentials,
    );
  };
  const buildCredit = noteFor(buildCreditNote, values['credit-prefix'], 0, 'Anulacion de la factura del set de pruebas');
  const buildDebit = noteFor(buildDebitNote, values['debit-prefix'], SET.creditNotes, 'Ajuste del valor de la factura del set de pruebas');

  const creditNotes = [];
  for (let index = 0; index < SET.creditNotes; index += 1) creditNotes.push(await sendToTestSet(context, await buildCredit(index)));
  const debitNotes = [];
  for (let index = 0; index < SET.debitNotes; index += 1) debitNotes.push(await sendToTestSet(context, await buildDebit(index)));
  await pollUntilDone(context, [...creditNotes, ...debitNotes], timing);

  for (const item of invoices) reportItem('Factura', item);
  for (const item of creditNotes) reportItem('Nota credito', item);
  for (const item of debitNotes) reportItem('Nota debito', item);

  const all = [...invoices, ...creditNotes, ...debitNotes];
  const count = (state) => all.filter((item) => stateOf(item) === state).length;
  report(
    'Resumen',
    `${all.length} documentos, ${count('accepted')} aceptados, ${count('rejected')} rechazados, ${count('processing')} en proceso`,
  );
  return count('accepted') === all.length ? 0 : 1;
};

const sendCreditNote = async (context, values, timing) => {
  const consecutive = positiveInteger('consecutive', required(values, 'consecutive'));
  const invoice = {
    number: required(values, 'invoice-number'),
    cufe: matching('invoice-cufe', required(values, 'invoice-cufe'), /^[0-9a-f]{96}$/, 'el CUFE de 96 caracteres hexadecimales'),
    issueDate: matching('invoice-date', required(values, 'invoice-date'), /^\d{4}-\d{2}-\d{2}$/, 'una fecha AAAA-MM-DD'),
  };
  const buyer = buyerFrom(values);
  const exchangeRate = exchangeRateFrom(values, invoice.issueDate);
  const document = await buildCreditNote(
    {
      ...documentBase(context, copAmount('total', required(values, 'total')), consecutive),
      buyer,
      exchangeRate,
      consecutive,
      prefix: values.prefix,
      invoice,
      description: values.reason,
    },
    context.credentials,
  );
  report('Ambiente', context.config.environment);
  report('Numero', document.number);
  report('CUDE', document.cude);
  report('Factura anulada', `${invoice.number} ${invoice.cufe}`);

  if (context.config.environment === 'production') {
    const status = await context.dian.sendBillSync({ fileName: document.zipFileName, content: document.zip });
    report('Estado', describeStatus(status));
    for (const error of status.errors) report('Error', error);
    return status.state === 'accepted' ? 0 : 1;
  }

  const item = await sendToTestSet(context, document);
  await pollUntilDone(context, [item], timing);
  reportItem('Nota credito', item);
  return stateOf(item) === 'accepted' ? 0 : 1;
};

const MODES = { factura: sendInvoice, set: sendTestSet, 'nota-credito': sendCreditNote };

const main = async () => {
  const { values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true });
  const mode = MODES[positionals[0]];
  if (!mode || positionals.length !== 1) throw new Error(USAGE);
  const timing = {
    pollMs: positiveInteger('poll-ms', values['poll-ms']),
    maxPolls: positiveInteger('max-polls', values['max-polls']),
  };
  return mode(loadContext(), values, timing);
};

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(error instanceof Error ? error.message : 'Error inesperado');
    process.exitCode = 1;
  },
);
