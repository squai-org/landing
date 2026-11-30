import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';

const run = promisify(execFile);

const SOFTWARE_PIN = '73915';
const TECHNICAL_KEY = 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c';
const TEST_SET_ID = '11111111-2222-3333-4444-555555555555';
const ZIP_KEY = '358f9538-1f80-4ed5-a3f6-aaa1ef36bebd';
const REJECTION = 'Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.';
const INVOICE_CUFE = 'a'.repeat(96);

const envelope = (method: string, result: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="http://wcf.dian.colombia"><${method}Result xmlns:b="b" xmlns:i="i">${result}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const statusResponse = (inner: string) => envelope('GetStatusZip', `<b:DianResponse>${inner}</b:DianResponse>`);

const ACCEPTED =
  '<b:IsValid>true</b:IsValid><b:StatusCode>00</b:StatusCode><b:StatusDescription>Procesado Correctamente.</b:StatusDescription>';

interface DianRequest {
  action: string;
  body: string;
  document: string;
}

const documentIn = (body: string): string => {
  const content = /<wcf:contentFile>([^<]+)</.exec(body)?.[1];
  if (!content) return '';
  const zip = Buffer.from(content, 'base64');
  const nameLength = zip.readUInt16LE(26);
  const compressedSize = zip.readUInt32LE(18);
  return inflateRawSync(zip.subarray(30 + nameLength, 30 + nameLength + compressedSize)).toString('utf8');
};

const fakeDian = (statusResponses: string[] = []) => {
  const requests: DianRequest[] = [];
  let sent = 0;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    request.on('end', () => {
      const action = /IWcfDianCustomerServices\/(\w+)/.exec(request.headers['content-type'] ?? '')?.[1] ?? '';
      requests.push({ action, body, document: documentIn(body) });
      if (action === 'SendTestSetAsync') sent += 1;
      const reply =
        action === 'SendTestSetAsync'
          ? envelope(action, `<b:ErrorMessageList i:nil="true"/><b:ZipKey>${ZIP_KEY}-${sent}</b:ZipKey>`)
          : action === 'SendBillSync'
            ? envelope(action, ACCEPTED)
            : (statusResponses.shift() ?? statusResponse(ACCEPTED));
      response.writeHead(200, { 'content-type': 'application/soap+xml; charset=utf-8' }).end(reply);
    });
  });
  return { server, requests };
};

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

const listen = async (dian: Server): Promise<string> => {
  server = dian;
  await new Promise<void>((resolve) => dian.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(dian.address() as AddressInfo).port}/WcfDianCustomerServices.svc`;
};

const environment = (url: string, testSetId: string | null = TEST_SET_ID) => ({
  ...process.env,
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_SOFTWARE_PIN: SOFTWARE_PIN,
  DIAN_CONFIG: JSON.stringify({
    url,
    softwareId: '5f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
    ...(testSetId ? { testSetId } : {}),
    issuerAddress: 'Calle Falsa 123',
    resolution: {
      number: '18760000001',
      prefix: 'SETP',
      from: 990000000,
      to: 995000000,
      validFrom: '2019-01-19',
      validTo: '2030-01-19',
      technicalKey: TECHNICAL_KEY,
    },
  }),
});

const runScript = (args: string[], env: NodeJS.ProcessEnv) =>
  run(process.execPath, ['scripts/dian-documents.mjs', ...args, '--poll-ms', '10'], { env }).then(
    (result) => ({ ...result, code: 0 }),
    (error: { stdout: string; stderr: string; code: number }) => error,
  );

const textOf = (xml: string, path: string) => new RegExp(`${path}[\\s\\S]*?>([^<]+)<`).exec(xml)?.[1];

const expectNoSecrets = (output: string, env: NodeJS.ProcessEnv) => {
  for (const secret of [SOFTWARE_PIN, TECHNICAL_KEY, 'PRIVATE KEY', env.DIAN_CERTIFICATE?.split('\n')[2] ?? '']) {
    expect(output).not.toContain(secret);
  }
};

describe('factura de prueba en habilitacion', () => {
  it('envia la factura con el TestSetId y reporta numero, CUFE, trackId, estado y errores hasta que la DIAN responde', async () => {
    const { server: dian, requests } = fakeDian([
      statusResponse('<b:IsValid>false</b:IsValid><b:StatusCode></b:StatusCode><b:StatusDescription>Batch en proceso de validación.</b:StatusDescription>'),
      statusResponse(
        `<b:ErrorMessage><c:string>${REJECTION}</c:string></b:ErrorMessage><b:IsValid>false</b:IsValid><b:StatusCode>99</b:StatusCode><b:StatusDescription>Validación contiene errores en campos mandatorios.</b:StatusDescription>`,
      ),
    ]);
    const env = environment(await listen(dian));

    const { stdout, stderr, code } = await runScript(['factura', '--consecutive', '990000001'], env);
    const output = `${stdout}${stderr}`;

    expect(requests.map((request) => request.action)).toEqual(['SendTestSetAsync', 'GetStatusZip', 'GetStatusZip']);
    expect(requests[0]?.body).toContain(`<wcf:testSetId>${TEST_SET_ID}</wcf:testSetId>`);
    expect(requests[1]?.body).toContain(`<wcf:trackId>${ZIP_KEY}-1</wcf:trackId>`);
    expect(output).toContain('SETP990000001');
    expect(output).toMatch(/[0-9a-f]{96}/);
    expect(output).toContain(ZIP_KEY);
    expect(output).toContain('rejected');
    expect(output).toContain(REJECTION);
    expect(code).not.toBe(0);
    expectNoSecrets(output, env);
  });

  it('termina sin exito y sin imprimir credenciales cuando DIAN_CONFIG no es valido', async () => {
    const env = { ...environment('http://127.0.0.1:9/'), DIAN_CONFIG: `{"technicalKey":"${TECHNICAL_KEY}"` };

    const { stdout, stderr, code } = await runScript(['factura', '--consecutive', '990000001'], env);

    expect(code).not.toBe(0);
    expect(`${stdout}${stderr}`).toContain('DIAN_CONFIG');
    expect(`${stdout}${stderr}`).not.toContain(TECHNICAL_KEY);
  });
});

describe('set de pruebas de habilitacion', () => {
  it('envia 30 facturas, 10 notas credito y 10 notas debito con numeracion consecutiva en su bloque y reporta el resumen', async () => {
    const { server: dian, requests } = fakeDian();
    const env = environment(await listen(dian));

    const { stdout, stderr, code } = await runScript(['set', '--invoice-from', '994000001', '--note-from', '501'], env);
    const output = `${stdout}${stderr}`;
    const sent = requests.filter((request) => request.action === 'SendTestSetAsync');
    const numbers = sent.map((request) => textOf(request.document, '<cbc:ProfileExecutionID>2</cbc:ProfileExecutionID><cbc:ID'));
    const invoices = Array.from({ length: 30 }, (_, index) => `SETP${994000001 + index}`);
    const notes = (prefix: string) => Array.from({ length: 10 }, (_, index) => `${prefix}${501 + index}`);
    const referenced = (root: string) =>
      sent
        .filter((request) => request.document.includes(`<${root} `))
        .map((request) => textOf(request.document, '<cac:InvoiceDocumentReference><cbc:ID'));

    expect(code).toBe(0);
    expect(sent).toHaveLength(50);
    expect(sent.every((request) => request.body.includes(`<wcf:testSetId>${TEST_SET_ID}</wcf:testSetId>`))).toBe(true);
    expect(numbers.slice(0, 30)).toEqual(invoices);
    expect(new Set(numbers.slice(30))).toEqual(new Set([...notes('NC'), ...notes('ND')]));
    expect(referenced('CreditNote').every((number) => invoices.includes(number ?? ''))).toBe(true);
    expect(referenced('DebitNote').every((number) => invoices.includes(number ?? ''))).toBe(true);
    for (const number of [...invoices, ...notes('NC'), ...notes('ND')]) expect(output).toContain(number);
    expect(output).toMatch(/50 documentos.*50 aceptados.*0 rechazados.*0 en proceso/);
    expectNoSecrets(output, env);
  });

  it('se niega a usar un bloque que empieza donde numera el Worker o que se sale de la resolucion', async () => {
    const { server: dian, requests } = fakeDian();
    const env = environment(await listen(dian));

    const atWorkerStart = await runScript(['set', '--invoice-from', '990000000', '--note-from', '1'], env);
    const belowMidpoint = await runScript(['set', '--invoice-from', '992499999', '--note-from', '1'], env);
    const pastRange = await runScript(['set', '--invoice-from', '994999990', '--note-from', '1'], env);
    const missing = await runScript(['set', '--note-from', '1'], env);

    for (const result of [atWorkerStart, belowMidpoint, pastRange, missing]) expect(result.code).not.toBe(0);
    expect(`${belowMidpoint.stdout}${belowMidpoint.stderr}`).toContain('SETP992500000');
    expect(`${missing.stdout}${missing.stderr}`).toContain('--invoice-from');
    expect(requests).toHaveLength(0);
  });
});

describe('nota credito manual por voided_invoiced', () => {
  const args = [
    'nota-credito',
    '--consecutive',
    '7',
    '--invoice-number',
    'SQ1001',
    '--invoice-cufe',
    INVOICE_CUFE,
    '--invoice-date',
    '2026-11-20',
    '--total',
    '399000',
  ];

  it('en produccion envia por SendBillSync una nota credito que anula la factura dada', async () => {
    const { server: dian, requests } = fakeDian();
    const env = environment(await listen(dian), null);

    const { stdout, stderr, code } = await runScript(args, env);
    const output = `${stdout}${stderr}`;
    const [request] = requests;

    expect(code).toBe(0);
    expect(requests.map((item) => item.action)).toEqual(['SendBillSync']);
    expect(request?.document).toContain('<CreditNote ');
    expect(request?.document).toContain('<cbc:ProfileExecutionID>1</cbc:ProfileExecutionID><cbc:ID>NC7</cbc:ID>');
    expect(textOf(request?.document ?? '', '<cac:InvoiceDocumentReference><cbc:ID')).toBe('SQ1001');
    expect(request?.document).toContain(`<cbc:UUID schemeName="CUFE-SHA384">${INVOICE_CUFE}</cbc:UUID>`);
    expect(request?.document).toContain('<cbc:IssueDate>2026-11-20</cbc:IssueDate>');
    expect(request?.document).toContain('<cbc:PayableAmount currencyID="COP">399000.00</cbc:PayableAmount>');
    expect(output).toContain('NC7');
    expect(output).toMatch(/CUDE: [0-9a-f]{96}/);
    expect(output).toContain('accepted');
    expectNoSecrets(output, env);
  });

  const sendNote = async (extra: string[], total = '399000') => {
    const { server: dian, requests } = fakeDian();
    const env = environment(await listen(dian), null);
    const result = await runScript([...args.map((arg) => (arg === '399000' ? total : arg)), ...extra], env);
    return { ...result, document: requests[0]?.document ?? '', requests };
  };

  const buyerArgs = (type: string, number: string) => [
    '--buyer-type',
    type,
    '--buyer-number',
    number,
    '--buyer-name',
    'Ana Maria Rios',
    '--buyer-email',
    'ana@empresa.co',
  ];

  const taxTotal = (xml: string) => /<cac:TaxTotal>[\s\S]*?<\/cac:TaxTotal>/.exec(xml)?.[0] ?? '';

  it('anula la factura de un comprador identificado con su documento y un total con centavos', async () => {
    const { code, document } = await sendNote(buyerArgs('cc', '1020304050'), '1234567.89');

    expect(code).toBe(0);
    expect(document).toContain('schemeName="13">1020304050</cbc:CompanyID>');
    expect(document).toContain('<cbc:RegistrationName>Ana Maria Rios</cbc:RegistrationName>');
    expect(document).not.toContain('222222222222');
    expect(taxTotal(document)).toContain('<cbc:Percent>19.00</cbc:Percent>');
    expect(document).toContain('<cbc:PayableAmount currencyID="COP">1234567.89</cbc:PayableAmount>');
  });

  it('con documento extranjero aplica la misma exencion de IVA que la factura', async () => {
    const { code, document } = await sendNote(buyerArgs('passport', 'AB123456'));

    expect(code).toBe(0);
    expect(document).toContain('schemeName="41">AB123456</cbc:CompanyID>');
    expect(taxTotal(document)).toContain('<cbc:Percent>0.00</cbc:Percent>');
    expect(taxTotal(document)).toContain('<cbc:TaxAmount currencyID="COP">0.00</cbc:TaxAmount>');
  });

  it('con NIT exige la razon social y la usa como nombre del comprador', async () => {
    const withoutCompany = await sendNote(buyerArgs('nit', '900373076'));
    const withCompany = await sendNote([...buyerArgs('nit', '900373076'), '--buyer-company', 'Empresa de Prueba S.A.S.']);

    expect(withoutCompany.code).not.toBe(0);
    expect(withoutCompany.requests).toHaveLength(0);
    expect(withCompany.code).toBe(0);
    expect(withCompany.document).toContain('<cbc:RegistrationName>Empresa de Prueba S.A.S.</cbc:RegistrationName>');
  });

  it('para una venta en USD informa la TRM de la factura en la nota', async () => {
    const { code, document } = await sendNote(['--currency', 'USD', '--trm', '4123.45', ...buyerArgs('passport', 'AB123456')], '411933.66');

    expect(code).toBe(0);
    expect(document).toContain('<cbc:TargetCurrencyCode>USD</cbc:TargetCurrencyCode>');
    expect(document).toContain('<cbc:CalculationRate>4123.45</cbc:CalculationRate>');
    expect(document).toMatch(/<cac:PaymentExchangeRate>[\s\S]*<cbc:Date>2026-11-20<\/cbc:Date>/);
    expect(document).toContain('<cbc:PayableAmount currencyID="COP">411933.66</cbc:PayableAmount>');
  });

  it.each([
    ['un tipo de documento desconocido', buyerArgs('dni', '123')],
    ['USD sin TRM', ['--currency', 'USD']],
    ['una TRM sin USD', ['--trm', '4123.45']],
  ])('rechaza %s sin llamar a la DIAN', async (_label, extra) => {
    const { code, requests } = await sendNote(extra);

    expect(code).not.toBe(0);
    expect(requests).toHaveLength(0);
  });

  it('rechaza un total con mas de dos decimales sin llamar a la DIAN', async () => {
    const { code, requests } = await sendNote([], '399000.123');

    expect(code).not.toBe(0);
    expect(requests).toHaveLength(0);
  });

  it('rechaza un CUFE mal formado sin llamar a la DIAN', async () => {
    const { server: dian, requests } = fakeDian();
    const env = environment(await listen(dian), null);

    const { code } = await runScript(args.map((arg) => (arg === INVOICE_CUFE ? 'abc' : arg)), env);

    expect(code).not.toBe(0);
    expect(requests).toHaveLength(0);
  });
});
