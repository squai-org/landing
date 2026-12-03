import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import app from '../../src/server/index';

const VERIFY_TOKEN = 'verify-token-de-prueba';
const withToken = { ...env, WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN };

const verify = (query: Record<string, string>, bindings: object = withToken) =>
  app.request(
    `https://squai.io/api/whatsapp/webhook?${new URLSearchParams(query)}`,
    { method: 'GET' },
    bindings
  );

describe('GET /api/whatsapp/webhook', () => {
  it('responde el challenge en texto plano cuando el handshake es valido', async () => {
    const res = await verify({
      'hub.mode': 'subscribe',
      'hub.verify_token': VERIFY_TOKEN,
      'hub.challenge': '1158201444',
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(await res.text()).toBe('1158201444');
  });

  it('responde 403 con la forma de error de la API si el token no coincide', async () => {
    const res = await verify({
      'hub.mode': 'subscribe',
      'hub.verify_token': 'otro',
      'hub.challenge': '1158201444',
    });

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false });
  });

  it('responde 403 si hub.mode no es subscribe', async () => {
    const res = await verify({
      'hub.mode': 'unsubscribe',
      'hub.verify_token': VERIFY_TOKEN,
      'hub.challenge': '1158201444',
    });

    expect(res.status).toBe(403);
  });

  it('responde 403 si falta hub.challenge', async () => {
    const res = await verify({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN });

    expect(res.status).toBe(403);
  });

  it('responde 403 si el secreto no esta configurado', async () => {
    const res = await verify(
      { 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1158201444' },
      env
    );

    expect(res.status).toBe(403);
  });

  it('no exige cabecera Origin ni pasa por rate limit', async () => {
    const limited = {
      ...withToken,
      API_RATE_LIMITER: { limit: async () => ({ success: false }) },
    };
    const res = await verify(
      { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': 'abc' },
      limited
    );

    expect(res.status).toBe(200);
  });
});
