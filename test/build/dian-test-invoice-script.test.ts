import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';

const run = promisify(execFile);

const SOFTWARE_PIN = '73915';
const TECHNICAL_KEY = 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c';
const TEST_SET_ID = '11111111-2222-3333-4444-555555555555';
const ZIP_KEY = '358f9538-1f80-4ed5-a3f6-aaa1ef36bebd';
const REJECTION = 'Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.';

const envelope = (method: string, result: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="http://wcf.dian.colombia"><${method}Result xmlns:b="b" xmlns:i="i">${result}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const statusResponse = (inner: string) => envelope('GetStatusZip', `<b:DianResponse>${inner}</b:DianResponse>`);

const fakeDian = (statusResponses: string[]) => {
  const requests: { action: string; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    request.on('end', () => {
      const action = /IWcfDianCustomerServices\/(\w+)/.exec(request.headers['content-type'] ?? '')?.[1] ?? '';
      requests.push({ action, body });
      const reply =
        action === 'SendTestSetAsync'
          ? envelope(action, `<b:ErrorMessageList i:nil="true"/><b:ZipKey>${ZIP_KEY}</b:ZipKey>`)
          : (statusResponses.shift() ?? '');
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

const environment = (url: string) => ({
  ...process.env,
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_SOFTWARE_PIN: SOFTWARE_PIN,
  DIAN_CONFIG: JSON.stringify({
    url,
    softwareId: '5f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
    testSetId: TEST_SET_ID,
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

const runScript = (env: NodeJS.ProcessEnv) =>
  run(process.execPath, ['scripts/dian-test-invoice.mjs', '--consecutive', '990000001', '--poll-ms', '10'], { env }).then(
    (result) => ({ ...result, code: 0 }),
    (error: { stdout: string; stderr: string; code: number }) => error,
  );

describe('script de la primera factura en habilitacion', () => {
  it('envia la factura con el TestSetId y reporta numero, CUFE, trackId, estado y errores hasta que la DIAN responde', async () => {
    const { server: dian, requests } = fakeDian([
      statusResponse('<b:IsValid>false</b:IsValid><b:StatusCode></b:StatusCode><b:StatusDescription>Batch en proceso de validación.</b:StatusDescription>'),
      statusResponse(
        `<b:ErrorMessage><c:string>${REJECTION}</c:string></b:ErrorMessage><b:IsValid>false</b:IsValid><b:StatusCode>99</b:StatusCode><b:StatusDescription>Validación contiene errores en campos mandatorios.</b:StatusDescription>`,
      ),
    ]);
    const env = environment(await listen(dian));

    const { stdout, stderr, code } = await runScript(env);
    const output = `${stdout}${stderr}`;

    expect(requests.map((request) => request.action)).toEqual(['SendTestSetAsync', 'GetStatusZip', 'GetStatusZip']);
    expect(requests[0]?.body).toContain(`<wcf:testSetId>${TEST_SET_ID}</wcf:testSetId>`);
    expect(requests[1]?.body).toContain(`<wcf:trackId>${ZIP_KEY}</wcf:trackId>`);
    expect(output).toContain('SETP990000001');
    expect(output).toMatch(/[0-9a-f]{96}/);
    expect(output).toContain(ZIP_KEY);
    expect(output).toContain('rejected');
    expect(output).toContain(REJECTION);
    expect(code).not.toBe(0);
    for (const secret of [SOFTWARE_PIN, TECHNICAL_KEY, 'PRIVATE KEY', env.DIAN_CERTIFICATE?.split('\n')[2] ?? '']) {
      expect(output).not.toContain(secret);
    }
  });

  it('termina sin exito y sin imprimir credenciales cuando DIAN_CONFIG no es valido', async () => {
    const env = { ...environment('http://127.0.0.1:9/'), DIAN_CONFIG: `{"technicalKey":"${TECHNICAL_KEY}"` };

    const { stdout, stderr, code } = await runScript(env);

    expect(code).not.toBe(0);
    expect(`${stdout}${stderr}`).toContain('DIAN_CONFIG');
    expect(`${stdout}${stderr}`).not.toContain(TECHNICAL_KEY);
  });
});
