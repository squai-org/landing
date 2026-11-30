import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, selector: string) => {
  const start = css.indexOf(`${selector} {`);
  return start === -1 ? '' : css.slice(start, css.indexOf('}', start));
};

const keyFacts = read('src/components/OneKeyFacts.astro');
const keyFactsCss = keyFacts.slice(keyFacts.indexOf('<style>'));

describe('Datos clave y la seccion que le sigue', () => {
  it('el relleno inferior base es el de landing-design', () => {
    expect(rule(keyFactsCss, '.one-facts')).toContain('padding: var(--section-py) 0 var(--books-pb);');
  });

  it('solo reserva el alto de las esquinas cuando Es para ti le sigue de inmediato', () => {
    expect(rule(keyFactsCss, '.one-facts:has(+ :global(.one-fit))')).toContain('padding-bottom: max(var(--books-pb), var(--edge-r));');
  });
});

describe('Seccion del video', () => {
  it('recibe el id ya validado y no lo vuelve a derivar', () => {
    const video = read('src/components/VideoSection.astro');
    const page = read('src/pages/servicios/[slug].astro');

    expect(video).toContain('videoId: string;');
    expect(video).not.toContain('youtubeVideoId');
    expect(video).not.toMatch(/\)!/);
    expect(page).toContain('<VideoSection video={service.video} videoId={videoId} />');
  });
});
