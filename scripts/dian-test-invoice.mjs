import { parseArgs } from 'node:util';
import { dianIssuer } from '../src/config/dian.ts';
import { buildElectronicDocument, createDianClient, parseDianConfig } from '../src/server/dian/index.ts';

const USAGE =
  'Uso: node scripts/dian-test-invoice.mjs --consecutive <numero SETP> [--total <COP>] [--poll-ms <ms>] [--max-polls <n>]';

const requiredEnv = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
};

const positiveInteger = (name, value) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`--${name} debe ser un entero positivo. ${USAGE}`);
  return number;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = (label, value) => console.log(`${label}: ${value}`);

const main = async () => {
  const { values } = parseArgs({
    options: {
      consecutive: { type: 'string' },
      total: { type: 'string', default: '10000' },
      'poll-ms': { type: 'string', default: '5000' },
      'max-polls': { type: 'string', default: '60' },
    },
  });
  if (!values.consecutive) throw new Error(USAGE);

  const config = parseDianConfig(requiredEnv('DIAN_CONFIG'));
  if (config.environment !== 'test' || !config.testSetId) {
    throw new Error('DIAN_CONFIG no trae testSetId: este script solo envia a la DIAN de habilitacion');
  }
  const certificate = requiredEnv('DIAN_CERTIFICATE');
  const consecutive = positiveInteger('consecutive', values.consecutive);
  const pollMs = positiveInteger('poll-ms', values['poll-ms']);
  const maxPolls = positiveInteger('max-polls', values['max-polls']);

  const document = await buildElectronicDocument(
    {
      environment: config.environment,
      consecutive,
      issuedAt: new Date(),
      fileSequence: consecutive,
      resolution: config.resolution,
      issuer: {
        name: dianIssuer.name,
        nit: dianIssuer.nit,
        dv: dianIssuer.dv,
        taxLevelCode: dianIssuer.taxLevelCode,
        address: { ...dianIssuer.location, line: config.issuerAddress },
      },
      item: { code: 'squai-one', description: 'Squai One' },
      total: positiveInteger('total', values.total),
      paymentMeansCode: '48',
    },
    { certificate, softwareId: config.softwareId, softwarePin: requiredEnv('DIAN_SOFTWARE_PIN') },
  );
  report('Numero', document.number);
  report('CUFE', document.cufe);

  const dian = createDianClient({ url: config.url, certificate });
  const submission = await dian.sendTestSetAsync({
    fileName: document.zipFileName,
    content: document.zip,
    testSetId: config.testSetId,
  });
  report('trackId', submission.trackId ?? '(sin trackId)');
  for (const error of submission.errors) report('Error', error);
  if (!submission.trackId) return 1;

  for (let poll = 1; poll <= maxPolls; poll += 1) {
    await wait(pollMs);
    const [status] = await dian.getStatusZip(submission.trackId);
    if (!status || status.state === 'processing') {
      report('Estado', `processing (consulta ${poll}/${maxPolls}) ${status?.description ?? ''}`.trim());
      continue;
    }
    report('Estado', `${status.state} [${status.statusCode}] ${status.description} ${status.message}`.trim());
    for (const error of status.errors) report('Error', error);
    return status.state === 'accepted' ? 0 : 1;
  }
  report('Estado', 'processing: la DIAN no respondio a tiempo; consulte de nuevo el trackId');
  return 1;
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
