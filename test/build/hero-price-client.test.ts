import { afterEach, describe, expect, it, vi } from 'vitest';
import { heroChipText, offerText } from '../../src/lib/price-presentation';

const offer = offerText({ discountLabel: '{percent}% de descuento', deadlineLabel: 'hasta el {date}.' }, { percent: 20, deadline: '31 de dic' });
const reference = { COP: 499000, USD: 185 };

const makeChip = (endpoint: string) => {
  const chip = { textContent: '', dataset: { priceEndpoint: endpoint, referencePrices: JSON.stringify(reference), offer } as Record<string, string> };
  return { chip, root: { querySelector: () => chip } as unknown as ParentNode };
};

const answer = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));

afterEach(() => vi.unstubAllGlobals());

describe('chip de precio del hero en el cliente', () => {
  it('pinta el chip con la moneda por defecto del visitante', async () => {
    const { showHeroPrice } = await import('../../src/lib/hero-price-client');
    for (const [defaultCurrency, endpoint] of [['COP', '/api/a'], ['USD', '/api/b']] as const) {
      answer({ program: { prices: { COP: 399000, USD: 148 }, defaultCurrency } });
      const { chip, root } = makeChip(endpoint);
      await showHeroPrice(root);
      expect(chip.textContent).toBe(heroChipText({ prices: { COP: 399000, USD: 148 }, reference, currency: defaultCurrency, offer }));
      expect(chip.dataset.state).toBe('ready');
    }
  });

  it('con el descuento vencido pinta solo el precio', async () => {
    const { showHeroPrice } = await import('../../src/lib/hero-price-client');
    answer({ program: { prices: { COP: 499000, USD: 185 }, defaultCurrency: 'COP' } });
    const { chip, root } = makeChip('/api/vencido');
    await showHeroPrice(root);
    expect(chip.textContent).toBe('$499.000 COP');
  });

  it('si la carga falla o no hay precio deja el chip sin tocar', async () => {
    const { showHeroPrice } = await import('../../src/lib/hero-price-client');
    for (const [body, ok, endpoint] of [[{}, false, '/api/falla'], [{ program: { prices: {}, defaultCurrency: 'COP' } }, true, '/api/sin-precio'], [{ program: { prices: { COP: 1 } } }, true, '/api/sin-moneda']] as const) {
      answer(body, ok);
      const { chip, root } = makeChip(endpoint);
      await showHeroPrice(root);
      expect(chip.textContent).toBe('');
      expect(chip.dataset.state).toBeUndefined();
    }
  });

  it('sin chip en la pagina no pide nada', async () => {
    const { showHeroPrice } = await import('../../src/lib/hero-price-client');
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    await showHeroPrice({ querySelector: () => null } as unknown as ParentNode);
    expect(request).not.toHaveBeenCalled();
  });
});
