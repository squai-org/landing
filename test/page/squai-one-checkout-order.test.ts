import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeHtml, sectionOf, site } from './content';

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

  it('la fecha limite va en la columna del titulo, despues del cupo, y sale de la lista de fechas', () => {
    const [deadline, ...otherDates] = site.ui.checkout.datesItems;
    const text = decodeHtml(section);
    const seats = text.indexOf('checkout-seats');
    const deadlineAt = text.indexOf(deadline!);
    const formAt = text.indexOf('id="checkout-form"');
    const datesBlock = text.slice(text.indexOf('checkout-dates'));

    expect(deadlineAt).toBeGreaterThan(seats);
    expect(deadlineAt).toBeLessThan(formAt);
    expect(datesBlock).not.toContain(deadline);
    for (const date of otherDates) expect(datesBlock).toContain(date);
  });

  it('la factura va despues de los consentimientos y antes del Turnstile', () => {
    const terms = section.indexOf('name="terms_consent"');
    const privacy = section.indexOf('name="privacy_consent"');
    const invoice = section.indexOf('name="invoice_requested"');
    const widget = section.indexOf('turnstile-wrap');
    const submit = section.indexOf('data-sales-panel="form"');

    expect(invoice).toBeGreaterThan(Math.max(terms, privacy));
    if (widget !== -1) expect(widget).toBeGreaterThan(invoice);
    expect(invoice).toBeLessThan(submit);
  });

  it('bajo el boton van el pago seguro y despues la nota de cesion y devolucion, del contenido', () => {
    const panel = decodeHtml(section.slice(section.indexOf('data-sales-panel="form"')));
    const { secureNote, cessionNote } = site.ui.checkout;

    expect(cessionNote).toEqual(expect.any(String));
    expect(panel.indexOf(secureNote!)).toBeGreaterThan(panel.indexOf('<button'));
    expect(panel.indexOf(cessionNote!)).toBeGreaterThan(panel.indexOf(secureNote!));
  });

  it('el escudo de la nota de cesion tiene el mismo tamano, trazo y color que el candado', () => {
    const notes = section.match(/<p class="[^"]*secure-note[^"]*"[\s\S]*?<\/p>/g) ?? [];
    const svgTag = (note: string) => note.match(/<svg[^>]*>/)?.[0] ?? '';
    const sized = (note: string) => ['width', 'height', 'stroke-width', 'viewBox', 'stroke', 'fill'].map((name) => svgTag(note).match(new RegExp(`${name}="([^"]*)"`))?.[1]);

    expect(notes).toHaveLength(2);
    expect(sized(notes[1]!)).toEqual(sized(notes[0]!));
    expect(notes[1]).toContain('<path d="m9 12 2 2 4-4"');
    expect(svgTag(notes[1]!)).toContain('aria-hidden="true"');
  });

  it('cada casilla de consentimiento es obligatoria y tiene donde mostrar su error', () => {
    for (const name of ['terms_consent', 'privacy_consent']) {
      const tag = section.match(new RegExp(`<input\\b[^>]*name="${name}"[^>]*>`))?.[0] ?? '';

      expect(tag, name).toMatch(/\srequired[\s>=]/);
      expect(section).toContain(`data-field-error="${name}"`);
    }
  });
});
