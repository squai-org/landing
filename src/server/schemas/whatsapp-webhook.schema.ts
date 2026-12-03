import { z } from 'zod';

const message = z.object({
  from: z.string().min(1),
  type: z.string(),
});

const messagesChange = z.object({
  field: z.literal('messages'),
  value: z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z.array(message).optional(),
  }),
});

export const whatsappWebhookEnvelopeSchema = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(z.unknown()) })),
});

export const whatsappMessagesChangeSchema = messagesChange;
