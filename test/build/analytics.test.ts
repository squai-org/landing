import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyticsFor } from '../../src/lib/analytics';
import { startAnalytics, track, type ScriptHost } from '../../src/lib/analytics-client';
import { SITE_URL } from '../../src/config/site';

const config = {
  umamiWebsiteId: 'umami-id',
  clarityProjectId: 'clarity-id',
  pages: ['/servicios/squai-one', '/gracias'],
};

const canonicalHost = new URL(SITE_URL).hostname;

interface ScriptElement {
  async: boolean;
  src: string;
  dataset: Record<string, string | undefined>;
}

const fakeDocument = () => {
  const appended: ScriptElement[] = [];
  const document: ScriptHost = {
    createElement: () => ({ async: false, src: '', dataset: {} }),
    head: { appendChild: (node) => appended.push(node as ScriptElement) },
  };
  return { appended, document };
};

describe('que paginas cargan analitica', () => {
  it('solo las paginas de la lista', () => {
    expect(analyticsFor(config, '/servicios/squai-one')).toEqual({
      umamiWebsiteId: 'umami-id',
      clarityProjectId: 'clarity-id',
    });
    expect(analyticsFor(config, '/gracias')).toBeDefined();
    expect(analyticsFor(config, '/')).toBeUndefined();
    expect(analyticsFor(config, '/politica-de-privacidad')).toBeUndefined();
    expect(analyticsFor(config, '/servicios/otro')).toBeUndefined();
  });

  it('sin IDs no carga nada', () => {
    expect(analyticsFor({ ...config, umamiWebsiteId: '', clarityProjectId: '' }, '/gracias')).toBeUndefined();
  });

  it('un proveedor sin ID no se carga y el otro si', () => {
    expect(analyticsFor({ ...config, clarityProjectId: '' }, '/gracias')).toEqual({ umamiWebsiteId: 'umami-id' });
  });
});

describe('carga en el navegador', () => {
  it('no carga scripts fuera del dominio canonico', () => {
    const { appended, document } = fakeDocument();
    startAnalytics({ umamiWebsiteId: 'a', clarityProjectId: 'b' }, 'localhost', document);
    startAnalytics({ umamiWebsiteId: 'a', clarityProjectId: 'b' }, 'preview.squai.workers.dev', document);

    expect(appended).toHaveLength(0);
  });

  it('en el dominio canonico carga Umami y Clarity con sus IDs', () => {
    const { appended, document } = fakeDocument();
    vi.stubGlobal('window', {});

    startAnalytics({ umamiWebsiteId: 'a', clarityProjectId: 'b' }, canonicalHost, document);

    const sources = appended.map((node) => node.src);
    expect(sources).toHaveLength(2);
    expect(sources.some((src) => src.startsWith('https://cloud.umami.is/'))).toBe(true);
    expect(sources.some((src) => src.endsWith('/b') && src.includes('clarity.ms'))).toBe(true);
    const umami = appended.find((node) => node.src.includes('umami'));
    expect(umami?.dataset).toMatchObject({ websiteId: 'a', domains: canonicalHost });
  });

  it('carga solo el proveedor con ID', () => {
    const { appended, document } = fakeDocument();
    vi.stubGlobal('window', {});

    startAnalytics({ umamiWebsiteId: 'a' }, canonicalHost, document);

    expect(appended).toHaveLength(1);
  });
});

describe('track()', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('no lanza sin window', () => {
    expect(() => track('evento', { a: 1 })).not.toThrow();
  });

  it('no lanza con window sin proveedores cargados', () => {
    vi.stubGlobal('window', {});

    expect(() => track('evento', { a: 1 })).not.toThrow();
  });

  it('manda a Umami nombre y propiedades, y a Clarity solo el nombre', () => {
    const umami = { track: vi.fn() };
    const clarity = vi.fn();
    vi.stubGlobal('window', { umami, clarity });

    track('pago_iniciado', { programa: 'one', cuotas: 2 });

    expect(umami.track).toHaveBeenCalledWith('pago_iniciado', { programa: 'one', cuotas: 2 });
    expect(clarity).toHaveBeenCalledWith('event', 'pago_iniciado');
  });

  it('un proveedor que falla no impide al otro ni lanza', () => {
    const clarity = vi.fn();
    vi.stubGlobal('window', {
      umami: {
        track: () => {
          throw new Error('roto');
        },
      },
      clarity,
    });

    expect(() => track('evento')).not.toThrow();
    expect(clarity).toHaveBeenCalledWith('event', 'evento');
  });
});
