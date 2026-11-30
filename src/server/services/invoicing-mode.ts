import { DianConfigError, parseDianConfig, type DianConfig } from '../dian';
import { colombiaDate } from '../lib/time';
import type { Env } from '../types';

export type Invoicing =
  | { mode: 'off' }
  | { mode: 'invalid'; detail: string }
  | { mode: 'on'; config: DianConfig; certificate: string; softwarePin: string };

export type ActiveInvoicing = Extract<Invoicing, { mode: 'on' }>;

type InvoicingSecrets = Required<Pick<Env, 'DIAN_CONFIG' | 'DIAN_CERTIFICATE' | 'DIAN_SOFTWARE_PIN'>>;

export const hasInvoicingSecrets = (env: Env): env is Env & InvoicingSecrets =>
  Boolean(env.DIAN_CONFIG && env.DIAN_CERTIFICATE && env.DIAN_SOFTWARE_PIN);

export const invoicingMode = (env: Env, now: Date): Invoicing => {
  if (!hasInvoicingSecrets(env)) return { mode: 'off' };
  const { DIAN_CONFIG: rawConfig, DIAN_CERTIFICATE: certificate, DIAN_SOFTWARE_PIN: softwarePin } = env;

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
