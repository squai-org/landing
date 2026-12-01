import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { sectionOf, site } from './content';

const dist = path.join(import.meta.dirname, '../../dist');

const focusableTags = (fragment: string) => fragment.match(/<(?:input|button|a|select)\b[^>]*>/g) ?? [];

describe('orden de la seccion de compra en Squai One', () => {
  let section = '';

  beforeAll(async () => {
    section = sectionOf(await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8'), 'inscripcion');
  });

  it('el DOM sigue el orden visual en movil: titulo, cupos, precio, moneda, formulario, incluye y fechas', () => {
    const marks = [
      'id="one-signup-title"',
      'checkout-seats',
      'data-bold-price',
      'data-currency-picker',
      'id="checkout-form"',
      'checkout-includes',
      'checkout-dates',
    ].map((mark) => section.indexOf(mark));

    expect(marks.every((index) => index >= 0)).toBe(true);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
  });

  it('el recorrido de teclado pasa por el formulario antes que por los enlaces de lo que incluye', () => {
    const form = section.indexOf('id="checkout-form"');
    const includes = section.indexOf('checkout-includes');
    const interactiveAfterIncludes = focusableTags(section.slice(includes));

    expect(form).toBeLessThan(includes);
    expect(interactiveAfterIncludes).toEqual([]);
  });

  it('el precio y su nota de IVA van antes del selector de moneda', () => {
    const picker = section.indexOf('data-currency-picker');
    const price = section.indexOf('data-bold-price');
    const vat = section.indexOf('data-vat-note');

    expect(price).toBeGreaterThan(-1);
    expect(vat).toBeGreaterThan(price);
    expect(vat).toBeLessThan(picker);
  });

  it('la nota de IVA sale del contenido y arranca oculta hasta conocer la moneda', () => {
    const note = section.match(/<[a-z]+[^>]*data-vat-note[^>]*>[^<]*/)?.[0] ?? '';

    expect(note).toContain(site.ui.checkout.investment.vatIncluded);
    expect(note).toMatch(/\shidden[\s>=]/);
  });
});
