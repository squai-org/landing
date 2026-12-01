import { heroChipText } from './price-presentation';
import { fetchProgram } from './program-client';

interface PriceChip {
  dataset: Record<string, string | undefined>;
  textContent: string | null;
}

interface ChipRoot {
  querySelector(selector: string): PriceChip | null;
}

export const showHeroPrice = async (root: ChipRoot): Promise<void> => {
  const chip = root.querySelector('[data-price-chip]');
  const endpoint = chip?.dataset.priceEndpoint;
  if (!chip || !endpoint) return;

  const program = await fetchProgram(endpoint);
  if (!program?.defaultCurrency) return;

  const text = heroChipText({
    prices: program.prices ?? {},
    reference: JSON.parse(chip.dataset.referencePrices ?? '{}'),
    currency: program.defaultCurrency,
    offer: chip.dataset.offer ?? '',
  });
  if (!text) return;

  chip.textContent = text;
  chip.dataset.state = 'ready';
};
