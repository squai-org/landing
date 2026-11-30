import { DianConfigError, parseDianConfig, type DianConfig } from '../dian';
import type { Env } from '../types';

export type Invoicing =
  | { mode: 'off' }
  | { mode: 'invalid'; detail: string }
  | { mode: 'on'; config: DianConfig; certificate: string; softwarePin: string };

const COLOMBIA_OFFSET_MS = -5 * 60 * 60 * 1000;

export const colombiaDate = (instant: Date) => new Date(instant.getTime() + COLOMBIA_OFFSET_MS).toISOString().slice(0, 10);

export const hasInvoicingSecrets = (env: Env) => Boolean(env.DIAN_CONFIG && env.DIAN_CERTIFICATE && env.DIAN_SOFTWARE_PIN);

export const invoicingMode = (env: Env, now: Date): Invoicing => {
  const { DIAN_CONFIG: rawConfig, DIAN_CERTIFICATE: certificate, DIAN_SOFTWARE_PIN: softwarePin } = env;
  if (!rawConfig || !certificate || !softwarePin) return { mode: 'off' };

  let config: DianConfig;
  try {
    config = parseDianConfig(rawConfig);
  } catch (error) {
    if (error instanceof DianConfigError) return { mode: 'invalid', detail: error.message };
    throw error;
  }

  const { resolution } = config;
  const today = colombiaDate(now);
  if (resolution.from > resolution.to) return { mode: 'invalid', detail: 'Rango de la resolucion invertido' };
  if (today < resolution.validFrom || today > resolution.validTo) {
    return { mode: 'invalid', detail: 'Resolucion fuera de vigencia' };
  }

  return { mode: 'on', config, certificate, softwarePin };
};
