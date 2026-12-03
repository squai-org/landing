import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import app from '../../src/server/index';
import copies from '../../src/content/copies.json';
import { whatsapp } from '../../src/config/whatsapp';

const APP_SECRET = 'app-secret-de-prueba';
const ACCESS_TOKEN = 'access-token-de-prueba';
const PHONE_NUMBER_ID = '1234567890';
const URL = 'https://squai.io/api/whatsapp/webhook';
const MAX_BODY_BYTES = whatsapp.maxWebhookBodyBytes;

const configured = {
  ...env,
  WHATSAPP_APP_SECRET: APP_SECRET,
  WHATSAPP_ACCESS_TOKEN: ACCESS_TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: PHONE_NUMBER_ID,
};

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

const sign = async (body: string, secret = APP_SECRET) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return `sha256=${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))}`;
};

const message = (from: string, type: string, extra: Record<string, unknown> = {}) => ({
  from,
  id: `wamid.${from}.${type}`,
  timestamp: '1700000000',
  type,
  ...extra,
});

const payload = (
  messages: object[],
  overrides: { object?: string; field?: string; phoneNumberId?: string; statuses?: object[] } = {}
) => ({
  object: overrides.object ?? 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA-ID',
      changes: [
        {
          field: overrides.field ?? 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: {
              display_phone_number: '15550000000',
              phone_number_id: overrides.phoneNumberId ?? PHONE_NUMBER_ID,
            },
            ...(messages.length ? { messages } : {}),
            ...(overrides.statuses ? { statuses: overrides.statuses } : {}),
          },
        },
      ],
    },
  ],
});

const post = async (
  body: string,
  { signature, bindings = configured }: { signature?: string | null; bindings?: object } = {}
) => {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const resolved = signature === undefined ? await sign(body) : signature;
  if (resolved !== null) headers['X-Hub-Signature-256'] = resolved;

  const res = await app.request(URL, { method: 'POST', headers, body }, bindings, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};

const postPayload = (data: object, options?: Parameters<typeof post>[1]) => post(JSON.stringify(data), options);

const graphCalls = (spy: MockInstance<typeof fetch>) =>
  spy.mock.calls.filter(([input]) => String(input instanceof Request ? input.url : input).startsWith(whatsapp.graphApiOrigin));

const sent = (spy: MockInstance<typeof fetch>) =>
  graphCalls(spy).map(([input, init]) => {
    const request = input instanceof Request ? input : null;
    return {
      url: String(request ? request.url : input),
      headers: new Headers(request ? request.headers : (init as RequestInit).headers),
      body: JSON.parse(String((init as RequestInit | undefined)?.body ?? '{}')),
    };
  });

let fetchSpy: MockInstance<typeof fetch>;
let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.out' }] }), { status: 200 }));
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/whatsapp/webhook', () => {
  it('responde con el texto editable a cada mensaje de texto', async () => {
    const res = await postPayload(payload([message('573001112233', 'text', { text: { body: 'hola' } })]));

    expect(res.status).toBe(200);
    const [call] = sent(fetchSpy) as [ReturnType<typeof sent>[number]];
    expect(call.url).toBe(`${whatsapp.graphApiOrigin}/${whatsapp.graphApiVersion}/${PHONE_NUMBER_ID}/messages`);
    expect(call.headers.get('Authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(call.body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '573001112233',
      type: 'text',
      text: { body: copies.site.whatsapp.autoReply },
    });
  });

  it.each(['audio', 'image', 'sticker', 'document', 'location'])('responde a mensajes de tipo %s', async (type) => {
    const res = await postPayload(payload([message('573001112233', type)]));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(1);
  });

  it('manda una respuesta por cada mensaje, a su remitente', async () => {
    await postPayload(
      payload([
        message('573000000001', 'text', { text: { body: 'a' } }),
        message('573000000002', 'image'),
        message('573000000001', 'text', { text: { body: 'b' } }),
      ])
    );

    expect(sent(fetchSpy).map((call) => call.body.to)).toEqual(['573000000001', '573000000002', '573000000001']);
  });

  it.each(['reaction', 'system', 'unsupported'])('ignora mensajes de tipo %s', async (type) => {
    const res = await postPayload(payload([message('573001112233', type)]));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('solo responde a los mensajes que corresponden en un payload mixto', async () => {
    await postPayload(payload([message('573000000001', 'reaction'), message('573000000002', 'text', { text: { body: 'x' } })]));

    expect(sent(fetchSpy).map((call) => call.body.to)).toEqual(['573000000002']);
  });

  it('acepta notificaciones de estado sin responder', async () => {
    const res = await postPayload(payload([], { statuses: [{ id: 'wamid.x', status: 'delivered', recipient_id: '573001112233' }] }));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('ignora eventos de otro object', async () => {
    const res = await postPayload(payload([message('573001112233', 'text')], { object: 'page' }));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('ignora cambios de otro field', async () => {
    const res = await postPayload(payload([message('573001112233', 'text')], { field: 'account_update' }));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('ignora eventos de otro phone_number_id', async () => {
    const res = await postPayload(payload([message('573001112233', 'text')], { phoneNumberId: '999' }));

    expect(res.status).toBe(200);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('mantiene el 200 cuando la Graph API responde con error', async () => {
    fetchSpy.mockImplementation(async () => new Response('{"error":{}}', { status: 400 }));

    const res = await postPayload(payload([message('573001112233', 'text')]));

    expect(res.status).toBe(200);
    expect(graphCalls(fetchSpy)).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('mantiene el 200 cuando falla la red', async () => {
    fetchSpy.mockImplementation(async () => {
      throw new TypeError('network down');
    });

    const res = await postPayload(payload([message('573001112233', 'text')]));

    expect(res.status).toBe(200);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('rechaza con 401 una firma ausente', async () => {
    const res = await postPayload(payload([message('573001112233', 'text')]), { signature: null });

    expect(res.status).toBe(401);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('rechaza con 401 una firma inválida', async () => {
    const body = JSON.stringify(payload([message('573001112233', 'text')]));

    const res = await post(body, { signature: await sign(body, 'otro-secreto') });

    expect(res.status).toBe(401);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('rechaza con 401 una firma sin el prefijo sha256=', async () => {
    const body = JSON.stringify(payload([message('573001112233', 'text')]));
    const signature = (await sign(body)).replace('sha256=', '');

    const res = await post(body, { signature });

    expect(res.status).toBe(401);
  });

  it('rechaza con 400 un JSON inválido con firma válida', async () => {
    const res = await post('{no es json');

    expect(res.status).toBe(400);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('rechaza con 413 un cuerpo mayor a 64 KB sin evaluar la firma', async () => {
    const body = 'x'.repeat(MAX_BODY_BYTES + 1);

    const res = await post(body, { signature: 'sha256=invalida' });

    expect(res.status).toBe(413);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('rechaza con 413 un cuerpo en streaming sin Content-Length que supera 64 KB', async () => {
    const chunk = new Uint8Array(MAX_BODY_BYTES / 4).fill(120);
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls > 8) return controller.close();
        controller.enqueue(chunk);
      },
    });
    const ctx = createExecutionContext();

    const res = await app.request(
      URL,
      { method: 'POST', headers: { 'X-Hub-Signature-256': 'sha256=invalida' }, body: stream, duplex: 'half' } as RequestInit,
      configured,
      ctx
    );
    await waitOnExecutionContext(ctx);

    expect(res.status).toBe(413);
    expect(pulls).toBeLessThan(8);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('rechaza con 413 por Content-Length declarado mayor a 64 KB', async () => {
    const ctx = createExecutionContext();

    const res = await app.request(
      URL,
      { method: 'POST', headers: { 'Content-Length': String(MAX_BODY_BYTES + 1) }, body: 'x' },
      configured,
      ctx
    );
    await waitOnExecutionContext(ctx);

    expect(res.status).toBe(413);
    expect(sent(fetchSpy)).toHaveLength(0);
  });

  it('verifica la firma sobre los bytes crudos, no sobre texto re-codificado', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('{"object":"x","a":"'), 0xff, 0xfe, 0x22, 0x7d]);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(APP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = `sha256=${hex(await crypto.subtle.sign('HMAC', key, bytes))}`;
    const ctx = createExecutionContext();

    const res = await app.request(
      URL,
      { method: 'POST', headers: { 'X-Hub-Signature-256': signature }, body: bytes },
      configured,
      ctx
    );
    await waitOnExecutionContext(ctx);

    expect(res.status).toBe(200);
  });

  it('procesa los cambios validos aunque otro cambio no traiga metadata o sea de otro field', async () => {
    const valid = payload([message('573000000009', 'text')]).entry[0]!.changes[0]!;
    const res = await postPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA-ID',
          changes: [
            { field: 'account_update', value: { event: 'VERIFIED' } },
            { field: 'messages', value: { messaging_product: 'whatsapp' } },
            valid,
          ],
        },
      ],
    });

    expect(res.status).toBe(200);
    expect(sent(fetchSpy).map((call) => call.body.to)).toEqual(['573000000009']);
  });

  it.each(['WHATSAPP_APP_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'])(
    'responde 500 y no envía nada si falta %s',
    async (name) => {
      const bindings = { ...configured, [name]: undefined };

      const res = await postPayload(payload([message('573001112233', 'text')]), { bindings });

      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalled();
      expect(sent(fetchSpy)).toHaveLength(0);
    }
  );
});
