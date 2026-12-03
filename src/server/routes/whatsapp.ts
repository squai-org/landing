import { Hono } from 'hono';
import { whatsapp } from '../../config/whatsapp';
import { readBodyWithin } from '../lib/body';
import { defer } from '../lib/background';
import { ok } from '../lib/http';
import { handleWhatsAppWebhook, verifyWebhookHandshake } from '../services/whatsapp.service';
import type { AppBindings } from '../types';

export const whatsappRoute = new Hono<AppBindings>()
  .get('/webhook', (c) => {
    const challenge = verifyWebhookHandshake(c.env, {
      mode: c.req.query('hub.mode'),
      verifyToken: c.req.query('hub.verify_token'),
      challenge: c.req.query('hub.challenge'),
    });

    return c.text(challenge, 200);
  })
  .post('/webhook', async (c) => {
    const rawBody = await readBodyWithin(c.req.raw, whatsapp.maxWebhookBodyBytes);
    await handleWhatsAppWebhook(c.env, rawBody, c.req.header('x-hub-signature-256'), defer(c));

    return ok(c, {});
  });
