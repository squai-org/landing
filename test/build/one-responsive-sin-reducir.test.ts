import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

const mediaBlock = (css: string, query: string) => {
  const start = css.indexOf(`@media ${query} {`);
  if (start === -1) return '';
  let depth = 0;
  for (let index = css.indexOf('{', start); index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}' && --depth === 0) return css.slice(start, index + 1);
  }
  return '';
};

describe('ajustes responsive de Squai One que no reducen tamanos', () => {
  const checkout = read('src/components/Checkout.astro');
  const header = read('src/components/Header.astro');
  const arrows = read('src/components/CarouselArrows.astro');

  it('alinea por la caja de entrada los campos de una fila entre 1024 y 1366 px', () => {
    const block = mediaBlock(checkout, '(min-width: 1024px) and (max-width: 1366px)');

    expect(block).toMatch(/\.checkout-card \.one-signup-row > :global\(\.field-group\)\s*\{[^}]*justify-content:\s*flex-end/);
  });

  it('da 44 px a las flechas del carrusel entre 1024 y 1279 px sin bajar el tamano vigente', () => {
    const block = mediaBlock(arrows, '(min-width: 1024px) and (max-width: 1279px)');

    expect(block).toMatch(/\.slider-arrow\s*\{[^}]*width:\s*max\(var\(--slider-btn\),\s*44px\)/);
    expect(block).toMatch(/\.slider-arrow\s*\{[^}]*height:\s*max\(var\(--slider-btn\),\s*44px\)/);
  });

  it('da 44 px a las pildoras del menu entre 1024 y 1279 px solo en Squai One', () => {
    const block = mediaBlock(header, '(min-width: 1024px) and (max-width: 1279px)');

    expect(block).toMatch(/:global\(html\[data-service='squai-one'\]\) \.nav-pill\s*\{[^}]*height:\s*max\(var\(--pill-h\),\s*44px\)/);
  });

  it('separa mas las casillas del checkout con puntero grueso', () => {
    const block = mediaBlock(checkout.slice(checkout.indexOf('<style>')), '(pointer: coarse)');

    expect(block).toMatch(/\.checkout-consents[^{]*\{[^}]*gap:\s*1\.5rem/);
    expect(checkout.lastIndexOf('@media (pointer: coarse)')).toBeGreaterThan(checkout.indexOf('@media (min-width: 1024px) {'));
  });
});
