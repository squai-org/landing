import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import app from '../../src/server/index';

export const postBoldWebhook = async (bindings: Record<string, unknown>, body: string, signature: string) => {
  const ctx = createExecutionContext();
  const res = await app.request(
    'https://squai.io/api/checkout/webhook',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bold-signature': signature }, body },
    bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
};
