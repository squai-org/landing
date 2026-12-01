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

describe('Datos clave', () => {
  it('el relleno inferior base es el de landing-design', () => {
    expect(rule(keyFactsCss, '.one-facts')).toContain('padding: var(--section-py) 0 var(--books-pb);');
  });

  it('no reserva el alto de las esquinas: ninguna seccion con curva le sigue', () => {
    expect(keyFactsCss).not.toContain(':has(');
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

describe('uniones entre secciones con el orden nuevo', () => {
  const fit = read('src/components/AudienceFit.astro');
  const fitCss = fit.slice(fit.indexOf('<style>'));
  const videoSource = read('src/components/VideoSection.astro');
  const videoCss = videoSource.slice(videoSource.indexOf('<style>'));

  it('Es para ti va pegada al hero: sin solape ni curva propia y con el fondo del hero igual al suyo', () => {
    expect(fitCss).toContain(':global(.one-hero-band) ~ .one-fit { margin-top: 0; border-radius: 0; }');
    expect(fitCss).toContain(':global(.one-hero-band:has(~ .one-fit)) { background: var(--periwinkle-12); }');
  });

  it('el video se mete bajo Logros: sube el alto de la curva y lo recupera en su relleno superior', () => {
    const video = rule(videoCss, '.video-section');

    expect(video).toContain('margin-top: calc(var(--edge-r) * -1);');
    expect(video).toContain('padding-top: calc(var(--section-py) + var(--edge-r));');
    expect(video).toContain('padding-bottom: var(--section-py);');
    expect(video).toContain('border-radius: 0 0 var(--edge-r) var(--edge-r);');
  });
});
