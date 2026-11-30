import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { service } from './content';

const dist = path.join(import.meta.dirname, '../../dist');
const profiles = service('squai-one').audienceFit!.profiles;

const sectionOf = (html: string, id: string) => {
  const start = html.indexOf(`<section id="${id}"`);
  if (start === -1) throw new Error(`Sin <section id="${id}"> en el HTML`);
  return html.slice(start, html.indexOf('</section>', start));
};

describe('Squai One: Es para ti detiene el scroll en cada perfil', () => {
  let fit = '';

  beforeAll(async () => {
    fit = sectionOf(await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8'), 'para-quien');
  });

  it('declara un punto de snap por cada perfil del contenido', () => {
    const points = fit.match(/<[^>]*\bdata-fit-snap=/g) ?? [];

    expect(points).toHaveLength(profiles.length);
  });
});
