import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { youtubeVideoId } from '../../src/lib/youtube';
import { service } from './content';

const dist = path.join(import.meta.dirname, '../../dist');
const one = service('squai-one');
const hasVideo = one.video?.url !== undefined && youtubeVideoId(one.video.url) !== undefined;

const idsOf = (html: string) => [...html.matchAll(/<section\b[^>]*?\sid="([^"]+)"/g)].map((match) => match[1]);

describe('Squai One: orden de las secciones compiladas', () => {
  let ids: (string | undefined)[] = [];

  beforeAll(async () => {
    ids = idsOf(await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8'));
  });

  it('va de Hero a FAQ en el orden del programa, con el video solo si la URL es valida', () => {
    const expected = [
      'para-quien',
      'requisitos',
      'logros',
      ...(hasVideo ? ['presentacion'] : []),
      'datos-clave',
      'temario',
      'como-funciona',
      'equipo-one',
      'testimonios',
      'inscripcion',
      'faq',
    ];

    expect(ids.filter((id) => id !== undefined && expected.includes(id))).toEqual(expected);
  });

  it('el hero abre la pagina antes de Es para ti', async () => {
    const html = await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8');

    expect(html.indexOf('data-hero')).toBeGreaterThan(-1);
    expect(html.indexOf('data-hero')).toBeLessThan(html.indexOf('id="para-quien"'));
  });

  it('el marquee queda entre Como funciona y el Equipo', async () => {
    const html = await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8');

    expect(html.indexOf('id="como-funciona"')).toBeLessThan(html.indexOf('class="one-marquee"'));
    expect(html.indexOf('class="one-marquee"')).toBeLessThan(html.indexOf('id="equipo-one"'));
  });
});
