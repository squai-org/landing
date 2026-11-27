import { z } from 'zod';
import type { DianEnvironment } from './invoice.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const dianConfigSchema = z.object({
  url: z.url(),
  softwareId: z.string().min(1),
  testSetId: z.string().min(1).optional(),
  issuerAddress: z.string().min(1),
  resolution: z.object({
    number: z.string().min(1),
    prefix: z.string().min(1),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    validFrom: isoDate,
    validTo: isoDate,
    technicalKey: z.string().min(1),
  }),
});

export type DianConfig = z.infer<typeof dianConfigSchema> & { environment: DianEnvironment };

export class DianConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DianConfigError';
  }
}

const readJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    throw new DianConfigError('DIAN_CONFIG no es JSON valido');
  }
};

export const parseDianConfig = (raw: string): DianConfig => {
  const parsed = dianConfigSchema.safeParse(readJson(raw));
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '(raiz)'))];
    throw new DianConfigError(`DIAN_CONFIG invalido en: ${fields.join(', ')}`);
  }
  return { ...parsed.data, environment: parsed.data.testSetId ? 'test' : 'production' };
};
