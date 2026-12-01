import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeHtml, escapeRegExp, service } from './content';

const dist = path.join(import.meta.dirname, '../../dist');
const one = service('squai-one');

const sectionOf = (html: string, id: string) => {
  const marker = html.indexOf(`id="${id}"`);
  if (marker === -1) throw new Error(`Sin seccion ${id}`);
  const start = html.lastIndexOf('<section', marker);
  return html.slice(start, html.indexOf('</section>', marker));
};

const scrollLinks = (fragment: string) => fragment.match(/<a\b[^>]*data-scroll-to="[^"]*"[^>]*>/g) ?? [];
const buttons = (fragment: string) => scrollLinks(fragment).filter((tag) => /\bclass="[^"]*\bbtn\b/.test(tag));

describe('Squai One: CTA en Datos clave y Logros', () => {
  let page = '';

  beforeAll(async () => {
    page = await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8');
  });

  it('Datos clave tiene el boton del servicio hacia la Inscripcion debajo del encabezado', () => {
    const facts = sectionOf(page, 'datos-clave');
    const [button] = buttons(facts);

    expect(buttons(facts)).toHaveLength(1);
    expect(button).toContain(`href="#${one.cta.target}"`);
    expect(button).toContain(`data-scroll-to="${one.cta.target}"`);
    expect(decodeHtml(facts)).toMatch(new RegExp(`class="btn[^"]*"[^>]*>[\\s\\S]*?${escapeRegExp(one.cta.label)}`));
    expect(facts.indexOf(button!)).toBeGreaterThan(facts.indexOf('</h2>'));
    expect(facts.indexOf(button!)).toBeLessThan(facts.indexOf('data-sessions-track'));
  });

  it('Logros cierra con el boton del servicio hacia la Inscripcion despues del escenario', () => {
    const outcomes = sectionOf(page, 'logros');
    const [button] = buttons(outcomes);

    expect(buttons(outcomes)).toHaveLength(1);
    expect(button).toContain(`href="#${one.cta.target}"`);
    expect(decodeHtml(outcomes)).toContain(one.cta.label);
    expect(outcomes.indexOf(button!)).toBeGreaterThan(outcomes.lastIndexOf('</ul>'));
  });

  it('las tarjetas de Datos clave y del Temario siguen con su enlace para puntero fino', () => {
    const facts = sectionOf(page, 'datos-clave');
    const syllabus = sectionOf(page, 'temario');

    expect(facts.match(/class="session-slide-link"/g)).toHaveLength(one.keyFacts!.cards!.length);
    expect(syllabus.match(/class="session-slide-link"/g)).toHaveLength(one.syllabus!.modules.length);
  });

  it('Datos clave sigue el orden acordado', () => {
    const order = ['datos/en-vivo', 'incluye/incluye-2', 'incluye/incluye-1', 'datos/grupo', 'datos/comunidad', 'incluye/incluye-3', 'incluye/incluye-4'];
    const illustrations = one.keyFacts!.cards!.map((card) => card.illustration);

    expect(illustrations.map((src) => order.findIndex((slug) => src.includes(slug)))).toEqual(order.map((_, index) => index));
  });
});
