import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import app from '../../src/server/index';

const videoPath = '/video/hero.0123abcd.mp4';
const bytes = Uint8Array.from({ length: 1000 }, (_, index) => index % 251);
let etag = '"asset-hash"';

const chunked = (data: Uint8Array, size: number) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < data.length; offset += size) controller.enqueue(data.slice(offset, offset + size));
      controller.close();
    },
  });

const assetRequests: Request[] = [];

const fakeAssets = {
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assetRequests.push(request);
    if (new URL(request.url).pathname !== videoPath) return new Response('Not found', { status: 404 });
    if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
    return new Response(request.method === 'HEAD' ? null : chunked(bytes, 64), {
      headers: { 'Content-Type': 'video/mp4', ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' },
    });
  },
} as unknown as Fetcher;

const request = (headers: Record<string, string> = {}, method = 'GET', path = videoPath) =>
  app.request(`https://squai.io${path}`, { method, headers }, { ...env, ASSETS: fakeAssets });

const bodyOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

describe('video servido por rangos', () => {
  it('sin Range entrega el archivo completo y anuncia que acepta rangos', async () => {
    const response = await request();

    expect(response.status).toBe(200);
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(await bodyOf(response)).toEqual(bytes);
  });

  it('responde 206 con los bytes pedidos y su Content-Range', async () => {
    const response = await request({ Range: 'bytes=0-1' });

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 0-1/${bytes.length}`);
    expect(response.headers.get('Content-Length')).toBe('2');
    expect(await bodyOf(response)).toEqual(bytes.slice(0, 2));
  });

  it('recorta rangos que cruzan varios trozos del archivo', async () => {
    const response = await request({ Range: 'bytes=100-299' });

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 100-299/${bytes.length}`);
    expect(await bodyOf(response)).toEqual(bytes.slice(100, 300));
  });

  it('acepta rangos abiertos y los limita al final del archivo', async () => {
    const open = await request({ Range: 'bytes=900-' });
    const pastEnd = await request({ Range: 'bytes=990-5000' });

    expect(open.headers.get('Content-Range')).toBe(`bytes 900-999/${bytes.length}`);
    expect(await bodyOf(open)).toEqual(bytes.slice(900));
    expect(pastEnd.headers.get('Content-Range')).toBe(`bytes 990-999/${bytes.length}`);
    expect(await bodyOf(pastEnd)).toEqual(bytes.slice(990));
  });

  it('acepta rangos de sufijo', async () => {
    const response = await request({ Range: 'bytes=-10' });

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 990-999/${bytes.length}`);
    expect(await bodyOf(response)).toEqual(bytes.slice(990));
  });

  it('responde 416 a un rango fuera del archivo', async () => {
    const response = await request({ Range: 'bytes=1000-1001' });

    expect(response.status).toBe(416);
    expect(response.headers.get('Content-Range')).toBe(`bytes */${bytes.length}`);
  });

  it('ignora rangos multiples o mal formados y entrega el archivo completo', async () => {
    for (const range of ['bytes=0-1,5-6', 'items=0-1', 'bytes=5-2', 'bytes=abc']) {
      const response = await request({ Range: range });

      expect(response.status, range).toBe(200);
      expect(await bodyOf(response)).toEqual(bytes);
    }
  });

  it('entrega el archivo completo si If-Range no coincide con la version actual', async () => {
    const stale = await request({ Range: 'bytes=0-1', 'If-Range': '"otra-version"' });
    const fresh = await request({ Range: 'bytes=0-1', 'If-Range': etag });

    expect(stale.status).toBe(200);
    expect(fresh.status).toBe(206);
  });

  it('no reenvia Range a los assets, que no lo soportan', async () => {
    assetRequests.length = 0;
    await request({ Range: 'bytes=0-1' });

    expect(assetRequests.length).toBeGreaterThan(0);
    expect(assetRequests.every((assetRequest) => assetRequest.headers.get('Range') === null)).toBe(true);
  });

  it('mide el tamano una sola vez por version del archivo, porque los assets no traen Content-Length', async () => {
    etag = '"otra-version-del-video"';
    assetRequests.length = 0;

    const first = await request({ Range: 'bytes=0-1' });
    const afterFirst = assetRequests.length;
    const second = await request({ Range: 'bytes=2-3' });

    expect(first.headers.get('Content-Range')).toBe(`bytes 0-1/${bytes.length}`);
    expect(second.headers.get('Content-Range')).toBe(`bytes 2-3/${bytes.length}`);
    expect(afterFirst).toBe(2);
    expect(assetRequests.length - afterFirst).toBe(1);
    etag = '"asset-hash"';
  });

  it('cachea el archivo versionado de forma permanente y con cabeceras de seguridad', async () => {
    for (const response of [await request(), await request({ Range: 'bytes=0-1' })]) {
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains');
      expect(response.headers.get('ETag')).toBe(etag);
    }
  });

  it('responde HEAD con las cabeceras del rango y sin cuerpo', async () => {
    const response = await request({ Range: 'bytes=0-1' }, 'HEAD');

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 0-1/${bytes.length}`);
    expect(await response.text()).toBe('');
  });

  it('respeta la revalidacion con If-None-Match', async () => {
    const response = await request({ 'If-None-Match': etag });

    expect(response.status).toBe(304);
  });

  it('deja pasar el 404 de un video que no existe', async () => {
    const response = await request({}, 'GET', '/video/no-existe.mp4');

    expect(response.status).toBe(404);
  });
});
