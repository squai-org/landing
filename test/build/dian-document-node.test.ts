import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const moduleUrl = pathToFileURL('src/server/dian/index.ts').href;
const fixtureUrl = pathToFileURL('test/fixtures/dian-certificate.ts').href;

const script = `
import { buildElectronicDocument } from ${JSON.stringify(moduleUrl)};
import { TEST_CERTIFICATE_PEM } from ${JSON.stringify(fixtureUrl)};
const document = await buildElectronicDocument(
  {
    environment: 'test',
    consecutive: 990000002,
    issuedAt: new Date('2026-11-27T15:15:30Z'),
    fileSequence: 1,
    resolution: { number: '1', prefix: 'SETP', from: 990000000, to: 995000000, validFrom: '2019-01-19', validTo: '2030-01-19', technicalKey: 'clave' },
    issuer: {
      name: 'EMISOR DE PRUEBA S.A.S.', nit: '902071792', dv: '0', taxLevelCode: 'R-99-PN',
      address: { line: 'Calle Falsa 123', cityCode: '17001', cityName: 'Manizales', departmentCode: '17', departmentName: 'Caldas', countryCode: 'CO', countryName: 'Colombia' },
    },
    item: { code: 'squai-one', description: 'Programa de prueba' },
    total: 399000,
    paymentMeansCode: '48',
  },
  { certificate: TEST_CERTIFICATE_PEM, softwareId: 'software', softwarePin: '12345' },
);
process.stdout.write(JSON.stringify({ xml: document.xml, zip: Buffer.from(document.zip).toString('base64') }));
`;

describe('modulo de documentos electronicos en Node', () => {
  it('genera el ZIP con el XML firmado sin resolver imports con un bundler', () => {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    const { xml, zip } = JSON.parse(output) as { xml: string; zip: string };
    const bytes = Buffer.from(zip, 'base64');
    const nameLength = bytes.readUInt16LE(26);
    const compressedSize = bytes.readUInt32LE(18);
    const content = inflateRawSync(bytes.subarray(30 + nameLength, 30 + nameLength + compressedSize));

    expect(content.toString('utf8')).toBe(xml);
    expect(bytes.readUInt32LE(14)).toBe(crc32(content));
    expect(xml).toContain('<ds:SignatureValue');
  });
});
