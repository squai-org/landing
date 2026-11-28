import { z } from 'zod';

const TRM_DATASET_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';

const trmRows = z.array(z.object({ valor: z.string() }));

export interface Trm {
  rate: number;
  date: string;
}

export class TrmUnavailableError extends Error {
  constructor(date: string, reason: string) {
    super(`TRM no disponible para ${date}: ${reason}`);
    this.name = 'TrmUnavailableError';
  }
}

export const fetchTrm = async (date: string): Promise<Trm> => {
  const url = new URL(TRM_DATASET_URL);
  url.searchParams.set('$where', `vigenciadesde <= '${date}T00:00:00' AND vigenciahasta >= '${date}T00:00:00'`);
  url.searchParams.set('$order', 'vigenciadesde DESC');
  url.searchParams.set('$limit', '1');

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch (error) {
    throw new TrmUnavailableError(date, error instanceof Error ? error.message : 'error de red');
  }
  if (!res.ok) throw new TrmUnavailableError(date, `HTTP ${res.status}`);

  const parsed = trmRows.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new TrmUnavailableError(date, 'respuesta inesperada');
  const rate = Number(parsed.data[0]?.valor);
  if (!Number.isFinite(rate) || rate <= 0) throw new TrmUnavailableError(date, 'sin valor vigente');

  return { rate, date };
};
