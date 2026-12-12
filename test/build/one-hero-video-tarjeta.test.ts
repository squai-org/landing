import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { serviceSchema } from '../../src/content/schema';

const root = path.join(import.meta.dirname, '../..');

const loadOne = async () =>
  JSON.parse(await readFile(path.join(root, 'src/content/services/squai-one.json'), 'utf8')) as { hero: Record<string, unknown> } & Record<string, unknown>;

const campos = ['playLabel', 'pauseLabel', 'dialogTitle', 'closeLabel', 'replayLabel', 'ctaLabel'] as const;
const textos = Object.fromEntries(campos.map((campo) => [campo, `texto ${campo}`]));

const conVideo = async (video: unknown) => {
  const one = await loadOne();
  return serviceSchema.safeParse({ ...one, hero: { ...one.hero, video } });
};

describe('campo hero.video de Squai One', () => {
  it('el contenido publicado trae los 6 textos y el esquema los acepta', async () => {
    const parsed = serviceSchema.parse(await loadOne());

    expect(Object.keys(parsed.hero?.video ?? {}).sort()).toEqual([...campos].sort());
    for (const campo of campos) expect(parsed.hero?.video?.[campo]).toBeTruthy();
  });

  it('es opcional: sin el bloque el hero sigue valido', async () => {
    const one = await loadOne();
    const { video: _omitido, ...hero } = one.hero;

    expect(serviceSchema.safeParse({ ...one, hero }).success).toBe(true);
  });

  it('acepta el bloque completo', async () => {
    expect((await conVideo(textos)).success).toBe(true);
  });

  it.each(campos)('rechaza el bloque sin %s', async (campo) => {
    const { [campo]: _quitado, ...resto } = textos;

    expect((await conVideo(resto)).success).toBe(false);
  });

  it.each(campos)('rechaza %s vacio', async (campo) => {
    expect((await conVideo({ ...textos, [campo]: '' })).success).toBe(false);
  });

  it('el formulario del CMS edita los mismos campos', async () => {
    const pages = (await readFile(path.join(root, '.pages.yml'), 'utf8')).replace(/\r\n/g, '\n');
    const inicio = pages.indexOf('- name: one-hero\n');
    const fin = pages.indexOf('\n      - name: one-datos-clave', inicio);
    const formulario = pages.slice(inicio, fin);
    const bloque = formulario.slice(formulario.indexOf('- name: video'));

    expect(bloque).not.toBe('');
    for (const campo of campos) expect(bloque).toContain(`- name: ${campo}`);
  });
});

describe('estilos de la tarjeta de video del hero', () => {
  it('el play pulsante se apaga con prefers-reduced-motion', async () => {
    const fuente = (await readFile(path.join(root, 'src/components/OneHeroVideo.astro'), 'utf8')).replace(/\r\n/g, '\n');
    const inicio = fuente.indexOf('@media (prefers-reduced-motion: reduce)');

    expect(fuente).toMatch(/@keyframes one-hero-play-pulse/);
    expect(inicio).toBeGreaterThan(-1);
    expect(fuente.slice(inicio)).toMatch(/\.one-hero-play[^{]*\{[^}]*animation: none;/);
  });

  it('en movil la tarjeta queda centrada en el escenario', async () => {
    const fuente = (await readFile(path.join(root, 'src/components/OneHero.astro'), 'utf8')).replace(/\r\n/g, '\n');
    const inicio = fuente.indexOf('@media (max-width: 1023px)');
    const fin = fuente.indexOf('\n  }\n', inicio);
    const movil = fuente.slice(inicio, fin);
    const tarjeta = movil.match(/\.one-hero-person--video \{([^}]*)\}/)?.[1] ?? '';

    expect(tarjeta).toMatch(/left: 50%;/);
    expect(tarjeta).toMatch(/translate: -50%;/);
    expect(tarjeta).toMatch(/right: auto;/);
  });

  it('en celular el video va debajo del titulo, el resto debajo del video y sin etiquetas encima', async () => {
    const fuente = (await readFile(path.join(root, 'src/components/OneHero.astro'), 'utf8')).replace(/\r\n/g, '\n');
    const inicio = fuente.indexOf('@media (max-width: 767px) {\n    .one-hero.one-hero--video');
    const celular = fuente.slice(inicio, fuente.indexOf('\n  }\n', inicio));
    const orden = (selector: string) => Number(celular.match(new RegExp(`\\.one-hero--video \\.${selector} \\{[^}]*order: (\\d+);`))?.[1]);

    expect(inicio).toBeGreaterThan(-1);
    expect(celular).toMatch(/\.one-hero--video \.one-hero-copy \{ display: contents; \}/);
    expect(orden('one-hero-title')).toBeLessThan(orden('one-hero-stage'));
    for (const resto of ['one-hero-lead', 'one-hero-action', 'one-hero-chips']) {
      expect(orden(resto)).toBeGreaterThan(orden('one-hero-stage'));
    }
    expect(celular).toMatch(/\.one-hero-person--video \.one-hero-tags \{ display: none; \}/);
  });

  it('el reproductor recorta el video con bordes redondeados y sin anillo teal al abrir', async () => {
    const fuente = (await readFile(path.join(root, 'src/components/OneHeroVideo.astro'), 'utf8')).replace(/\r\n/g, '\n');

    expect(fuente).toMatch(/\.one-hero-player-video \{[^}]*border-radius: inherit;/);
    expect(fuente).toMatch(/\.one-hero-player \{[^}]*isolation: isolate;/);
    expect(fuente).toMatch(/\.one-hero-player-surface:focus-visible \{ outline: none; \}/);
  });
});
