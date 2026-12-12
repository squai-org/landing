import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ONE_HERO_VIDEO_CTA_ORIGIN } from '../../src/config/one';
import { decodeHtml, service } from './content';

const dist = path.join(import.meta.dirname, '../../dist');
const hero = service('squai-one').hero!;

let html = '';
let seccion = '';

beforeAll(async () => {
  html = await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8').catch(() => {
    throw new Error('Falta dist/servicios/squai-one.html: ejecuta pnpm build antes de pnpm test:dist');
  });
  const inicio = html.indexOf('id="inicio"');
  seccion = html.slice(inicio, html.indexOf('</section>', inicio));
});

const botonDe = () => /<button\b[^>]*data-hero-video-card[^>]*>([\s\S]*?)<\/button>/.exec(seccion);

describe.skipIf(!hero.video)('tarjeta de video del hero de Squai One', () => {
  const video = hero.video!;

  it('la tarjeta es un boton con el aria del contenido', () => {
    const boton = /<button\b[^>]*data-hero-video-card[^>]*>/.exec(seccion)?.[0] ?? '';

    expect(boton).not.toBe('');
    expect(boton).toContain('type="button"');
    expect(decodeHtml(boton)).toContain(`aria-label="${video.playLabel}"`);
  });

  it('el poster va dentro del boton, decorativo y con prioridad alta', () => {
    const imagen = /<img\b[^>]*>/.exec(botonDe()?.[1] ?? '')?.[0] ?? '';

    expect(imagen).toMatch(/ alt(=""| )/);
    expect(imagen).toMatch(/fetchpriority="high"/);
    expect(imagen).toMatch(/\/_astro\/hero-poster/);
  });

  it('el play es parte del boton', () => {
    expect(botonDe()?.[1] ?? '').toMatch(/class="[^"]*one-hero-play[^"]*"/);
  });

  it('expone los textos y la fuente del video en el contenedor para el dialogo', () => {
    const contenedor = decodeHtml(/<div\b[^>]*data-hero-video[ >][^>]*>/.exec(seccion)?.[0] ?? '');

    expect(contenedor).toContain('id="hero-video"');
    expect(contenedor).toContain(`data-dialog-title="${video.dialogTitle}"`);
    expect(contenedor).toContain(`data-close-label="${video.closeLabel}"`);
    expect(contenedor).toContain(`data-pause-label="${video.pauseLabel}"`);
    expect(contenedor).toContain(`data-replay-label="${video.replayLabel}"`);
    expect(contenedor).toContain(`data-cta-label="${video.ctaLabel}"`);
    expect(contenedor).toMatch(/data-video-src="\/video\/squai-one-hero\.[0-9a-f]{8}\.mp4"/);
  });

  it('note y sticker van dentro del contenedor de la tarjeta, fuera del boton', () => {
    const contenedor = /<div\b[^>]*data-hero-video[ >][\s\S]*$/.exec(seccion)?.[0] ?? '';
    const resto = decodeHtml(contenedor.replace(/<button\b[\s\S]*?<\/button>/, ''));

    expect(resto).toContain(hero.note);
    expect(resto).toContain(hero.sticker);
  });

  it('no muestra la foto', () => {
    expect(seccion).not.toMatch(/persona-laptop/);
  });
});

describe.skipIf(!hero.video)('dialogo del video del hero de Squai One', () => {
  const video = hero.video!;
  const dialogo = () => /<dialog\b[^>]*data-hero-video-dialog[^>]*>[\s\S]*?<\/dialog>/.exec(seccion)?.[0] ?? '';
  const etiqueta = (patron: RegExp) => decodeHtml(patron.exec(dialogo())?.[0] ?? '');

  it('es un dialog nativo nombrado con el titulo del contenido', () => {
    const apertura = etiqueta(/<dialog\b[^>]*>/);
    const titulo = /aria-labelledby="([^"]+)"/.exec(apertura)?.[1] ?? '';

    expect(titulo).not.toBe('');
    expect(decodeHtml(dialogo())).toMatch(new RegExp(`id="${titulo}"[^>]*>${video.dialogTitle}<`));
  });

  it('el video no tiene controles, no precarga y se reproduce en linea', () => {
    const etiquetaVideo = etiqueta(/<video\b[^>]*>/);

    expect(etiquetaVideo).not.toBe('');
    expect(etiquetaVideo).not.toMatch(/\scontrols\b/);
    expect(etiquetaVideo).toContain('preload="none"');
    expect(etiquetaVideo).toMatch(/\splaysinline\b/);
    expect(etiquetaVideo).toMatch(/src="\/video\/squai-one-hero\.[0-9a-f]{8}\.mp4"/);
  });

  it('el video no ofrece imagen en imagen ni reproduccion remota', () => {
    const etiquetaVideo = etiqueta(/<video\b[^>]*>/);

    expect(etiquetaVideo).toMatch(/\sdisablepictureinpicture\b/);
    expect(etiquetaVideo).toMatch(/\sdisableremoteplayback\b/);
  });

  it('las etiquetas de nota y sticker se renderizan una sola vez', () => {
    expect(seccion.match(/class="one-hero-tags"/g) ?? []).toHaveLength(1);
  });

  it('la superficie que pausa es un boton con el aria de reproducir', () => {
    const superficie = etiqueta(/<button\b[^>]*data-hero-video-surface[^>]*>/);

    expect(superficie).toContain('type="button"');
    expect(superficie).toContain(`aria-label="${video.playLabel}"`);
  });

  it('la X cierra con el aria del contenido', () => {
    const cerrar = etiqueta(/<button\b[^>]*data-hero-video-close[^>]*>/);

    expect(cerrar).toContain('type="button"');
    expect(cerrar).toContain(`aria-label="${video.closeLabel}"`);
  });

  it('la barra de avance es de solo lectura', () => {
    const barra = etiqueta(/<[a-z]+\b[^>]*data-hero-video-progress[^>]*>/);

    expect(barra).toMatch(/^<div\b/);
    expect(barra).not.toMatch(/tabindex|role="slider"/);
    expect(dialogo()).not.toMatch(/<input\b/);
  });

  it('el contenedor expone el aria de reproducir para alternarlo', () => {
    const contenedor = decodeHtml(/<div\b[^>]*data-hero-video[ >][^>]*>/.exec(seccion)?.[0] ?? '');

    expect(contenedor).toContain(`data-play-label="${video.playLabel}"`);
  });
});

describe.skipIf(!hero.video)('pantalla final del video del hero de Squai One', () => {
  const video = hero.video!;
  const final = () => /<div\b[^>]*data-hero-video-end[^>]*>[\s\S]*?<\/div>/.exec(seccion)?.[0] ?? '';

  it('esta oculta de inicio y vive dentro del reproductor', () => {
    const apertura = /<div\b[^>]*data-hero-video-end[^>]*>/.exec(seccion)?.[0] ?? '';
    const reproductor = /<div class="one-hero-player"[\s\S]*?<\/dialog>/.exec(seccion)?.[0] ?? '';

    expect(apertura).toMatch(/\shidden\b/);
    expect(reproductor).toContain('data-hero-video-end');
  });

  it('Volver a ver es un boton con el texto del contenido', () => {
    const boton = decodeHtml(/<button\b[^>]*data-hero-video-replay[^>]*>[\s\S]*?<\/button>/.exec(final())?.[0] ?? '');

    expect(boton).toContain('type="button"');
    expect(boton).toContain(`>${video.replayLabel}<`);
  });

  it('Inscribirme apunta a service.cta.target y cuenta como video-hero', () => {
    const destino = service('squai-one').cta.target;
    const enlace = decodeHtml(/<a\b[^>]*data-hero-video-cta[^>]*>[\s\S]*?<\/a>/.exec(final())?.[0] ?? '');

    expect(enlace).toContain(`href="#${destino}"`);
    expect(enlace).toContain(`data-scroll-to="${destino}"`);
    expect(enlace).toContain(`data-cta-origin="${ONE_HERO_VIDEO_CTA_ORIGIN}"`);
    expect(enlace).toContain(video.ctaLabel);
  });
});

describe.skipIf(!!hero.video)('hero sin video', () => {
  it('muestra la foto actual', () => {
    expect(seccion).toMatch(/persona-laptop/);
  });
});
