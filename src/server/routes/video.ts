import { Hono } from 'hono';
import { parseByteRange, sliceBytes } from '../lib/byte-range';
import type { AppBindings } from '../types';

const passthroughHeaders = ['Content-Type', 'ETag', 'Last-Modified'];
const sizeByEtag = new Map<string, number>();

const videoHeaders = (asset: Response) => {
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  });
  for (const name of passthroughHeaders) {
    const value = asset.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
};

const assetRequestFor = (request: Request, { method, conditional }: { method: string; conditional: boolean }) => {
  const headers = new Headers(request.headers);
  headers.delete('Range');
  headers.delete('If-Range');
  if (!conditional) {
    headers.delete('If-None-Match');
    headers.delete('If-Modified-Since');
  }
  return new Request(request.url, { method, headers });
};

const countBytes = async (body: ReadableStream<Uint8Array>) => {
  const reader = body.getReader();
  let total = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) total += chunk.value.byteLength;
  return total;
};

const assetSize = async (assets: Fetcher, request: Request, asset: Response) => {
  const declared = Number(asset.headers.get('Content-Length'));
  if (declared > 0) return declared;
  const etag = asset.headers.get('ETag');
  const known = etag ? sizeByEtag.get(etag) : undefined;
  if (known) return known;
  const probe = await assets.fetch(assetRequestFor(request, { method: 'GET', conditional: false }));
  if (probe.status !== 200 || !probe.body || probe.headers.get('ETag') !== etag) {
    await probe.body?.cancel();
    return null;
  }
  const measured = await countBytes(probe.body);
  if (etag) sizeByEtag.set(etag, measured);
  return measured;
};

export const videoRoute = new Hono<AppBindings>();

videoRoute.on(['GET', 'HEAD'], '*', async (c) => {
  const request = c.req.raw;
  const rangeHeader = request.headers.get('Range');
  const asset = await c.env.ASSETS.fetch(assetRequestFor(request, { method: request.method, conditional: !rangeHeader }));

  if (asset.status === 304) return new Response(null, { status: 304, headers: videoHeaders(asset) });
  if (asset.status !== 200) return asset;

  const headers = videoHeaders(asset);
  const ifRange = request.headers.get('If-Range');
  const whole = () => new Response(asset.body, { status: 200, headers });
  if (!rangeHeader || (ifRange && ifRange !== asset.headers.get('ETag'))) return whole();

  const size = await assetSize(c.env.ASSETS, request, asset);
  const range = size ? parseByteRange(rangeHeader, size) : 'whole';
  if (range === 'whole') return whole();

  if (range === 'unsatisfiable') {
    await asset.body?.cancel();
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  const length = range.end - range.start + 1;
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  headers.set('Content-Length', String(length));
  const body = asset.body ? asset.body.pipeThrough(sliceBytes(range)).pipeThrough(new FixedLengthStream(length)) : null;
  return new Response(body, { status: 206, headers });
});
