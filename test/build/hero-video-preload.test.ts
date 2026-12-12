import { describe, expect, it } from 'vitest';
import { preloadHeroVideo, type RangeRequestInit } from '../../src/lib/hero-video-preload';

const src = '/video/hero.0123abcd.mp4';

const setup = ({ saveData = false, fails = false } = {}) => {
  const video = { preload: 'none' };
  const calls: { url: string; init: RangeRequestInit }[] = [];
  let consumed = false;
  const fetcher = async (url: string, init: RangeRequestInit) => {
    calls.push({ url, init });
    if (fails) throw new Error('offline');
    return { arrayBuffer: async () => { consumed = true; return new ArrayBuffer(0); } };
  };
  const run = () => preloadHeroVideo({ video, src, bytes: 1000, fetcher, saveData });
  return { video, calls, run, wasConsumed: () => consumed };
};

describe('precarga del video del hero', () => {
  it('descarga solo el tramo inicial pedido, con prioridad baja', async () => {
    const { calls, run } = setup();

    await run();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(src);
    expect(calls[0]?.init.headers.Range).toBe('bytes=0-999');
    expect(calls[0]?.init.priority).toBe('low');
  });

  it('lee el cuerpo completo del tramo para que quede en la cache del navegador', async () => {
    const { run, wasConsumed } = setup();

    await run();

    expect(wasConsumed()).toBe(true);
  });

  it('despues deja que el video cargue sus metadatos, sin pedir el archivo completo', async () => {
    const { video, run } = setup();

    await run();

    expect(video.preload).toBe('metadata');
  });

  it('si la descarga falla no rompe y el video igual prepara sus metadatos', async () => {
    const { video, run } = setup({ fails: true });

    await expect(run()).resolves.toBeUndefined();
    expect(video.preload).toBe('metadata');
  });

  it('no baja la precarga si el video ya pidio mas que metadatos', async () => {
    const { video, run } = setup();
    video.preload = 'auto';

    await run();

    expect(video.preload).toBe('auto');
  });

  it('no precarga nada si el usuario activo el ahorro de datos', async () => {
    const { video, calls, run } = setup({ saveData: true });

    await run();

    expect(calls).toHaveLength(0);
    expect(video.preload).toBe('none');
  });
});
