import { Hono } from 'hono';
import { verifyWebhookHandshake } from '../services/whatsapp.service';
import type { AppBindings } from '../types';

export const whatsappRoute = new Hono<AppBindings>().get('/webhook', (c) => {
  const challenge = verifyWebhookHandshake(c.env, {
    mode: c.req.query('hub.mode'),
    verifyToken: c.req.query('hub.verify_token'),
    challenge: c.req.query('hub.challenge'),
  });

  return c.text(challenge, 200);
});
