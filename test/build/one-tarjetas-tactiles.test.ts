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

describe('tarjetas de Datos clave y Temario con puntero grueso', () => {
  const css = read('src/styles/one-sections.css');

  it('el enlace de la tarjeta desaparece con puntero grueso, asi no navega ni es parada de foco', () => {
    const coarse = mediaBlock(css, '(pointer: coarse)');

    expect(coarse).toMatch(/\.session-slide-link\s*\{[^}]*display:\s*none/);
  });

  it('el enlace sigue activo fuera de esa consulta', () => {
    const base = css.slice(css.indexOf('.session-slide-link {'));

    expect(base.slice(0, base.indexOf('}'))).not.toContain('display: none');
  });
});

describe('Lo que vas a lograr: aparicion de las metas', () => {
  const source = read('src/components/OneOutcomes.astro');

  it('las metas aparecen cuando el escenario asoma por abajo de la pantalla', () => {
    expect(source).not.toContain("'0px 0px -75% 0px'");
    expect(source).toMatch(/inView\(\s*stage,[\s\S]*?\{ margin: '0px 0px -(?:\d|1\d)% 0px' \}/);
  });

  it('con movimiento reducido se ven desde el inicio', () => {
    expect(source).toContain('let entered = prefersReducedMotion();');
  });
});
