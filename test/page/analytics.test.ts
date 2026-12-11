import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analytics } from '../../src/config/analytics';
import { ONE_HERO_VIDEO_CTA_ORIGIN } from '../../src/config/one';
import { site } from './content';

const dist = path.join(import.meta.dirname, '../../dist');

const readDist = async (file: string) => {
  try {
    return await readFile(path.join(dist, file), 'utf8');
  } catch {
    throw new Error(`Falta dist/${file}: ejecuta pnpm build antes de pnpm test:dist`);
  }
};

const distFileOf = (pagePath: string) => `${pagePath.replace(/^\//, '')}.html`;

const carriesAnalytics = (html: string) => html.includes('data-analytics=');

describe('analitica en el HTML compilado', () => {
  it.each(analytics.pages)('%s lleva la carga condicionada con los IDs', async (pagePath) => {
    const html = await readDist(distFileOf(pagePath));

    expect(carriesAnalytics(html)).toBe(true);
    expect(html).toContain(analytics.umamiWebsiteId);
    expect(html).toContain(analytics.clarityProjectId);
  });

  it.each(['index.html', 'politica-de-privacidad.html', 'terminos-de-servicio.html', 'retomar.html'])(
    '%s no lleva analitica',
    async (file) => {
      const html = await readDist(file);

      expect(carriesAnalytics(html)).toBe(false);
      expect(html).not.toContain(analytics.umamiWebsiteId);
      expect(html).not.toContain(analytics.clarityProjectId);
    }
  );

  it('ningun HTML embebe los scripts de los proveedores', async () => {
    const html = await readDist(distFileOf(analytics.pages[0]!));

    expect(html).not.toContain('cloud.umami.is');
    expect(html).not.toContain('clarity.ms/tag');
  });
});

describe('politica de privacidad y analitica', () => {
  const sectionTexts = site.legal.privacy.sections.map((section) => JSON.stringify(section));
  const mentioning = (provider: string) => sectionTexts.filter((text) => text.includes(provider));

  it('la pagina carga analitica con los IDs configurados', () => {
    expect(analytics.umamiWebsiteId).not.toBe('');
    expect(analytics.clarityProjectId).not.toBe('');
  });

  it.each(analytics.providers)('%s se nombra entre quienes reciben datos y en su propia seccion', (provider) => {
    expect(mentioning(provider).length).toBeGreaterThanOrEqual(2);
  });
});

describe('CTA hacia la Inscripcion declaran su origen', () => {
  const ctas = (html: string) => [...html.matchAll(/<a\b[^>]*data-scroll-to="inscripcion"[^>]*>/g)].map((match) => match[0]);
  const originOf = (tag: string) => tag.match(/data-cta-origin="([^"]*)"/)?.[1];

  it('cada CTA de squai-one lleva data-cta-origin', async () => {
    const found = ctas(await readDist('servicios/squai-one.html'));

    expect(found.length).toBeGreaterThan(0);
    found.forEach((tag) => expect(originOf(tag), tag).toMatch(/^[a-z-]+$/));
  });

  it('el origen es la seccion que contiene el CTA, el header o el video del hero', async () => {
    const html = await readDist('servicios/squai-one.html');
    const sectionIds = new Set([...html.matchAll(/<section\b[^>]*\sid="([^"]+)"/g)].map((match) => match[1]));
    const origins = new Set(ctas(html).map(originOf));

    origins.forEach((origin) => expect(origin === 'header' || origin === ONE_HERO_VIDEO_CTA_ORIGIN || sectionIds.has(origin!), origin).toBe(true));
  });
});
