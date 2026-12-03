import { z } from 'zod';

const message = z.object({
  from: z.string().min(1),
  type: z.string(),
});

const change = z.object({
  field: z.string(),
  value: z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z.array(message).optional(),
  }),
});

export const whatsappWebhookSchema = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(change) })),
});
