import { afterEach, describe, expect, it, vi } from 'vitest';

const personal = ['Ana Pérez', 'ana@correo.com', '3001234567', '1020304050', '+57'];

const stubProviders = async () => {
  vi.resetModules();
  const { funnel } = await import('../../src/lib/funnel-client');
  const umami = { track: vi.fn() };
  const clarity = vi.fn();
  vi.stubGlobal('window', { umami, clarity });
  return { umami, clarity, funnel };
};

afterEach(() => vi.unstubAllGlobals());

describe('eventos del embudo', () => {
  it('cta_click lleva la seccion de origen en cada click', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.ctaClick('header');
    funnel.ctaClick('datos-clave');

    expect(umami.track).toHaveBeenNthCalledWith(1, 'cta_click', { origin: 'header' });
    expect(umami.track).toHaveBeenNthCalledWith(2, 'cta_click', { origin: 'datos-clave' });
  });

  it('checkout_view se envia una sola vez por visita', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.checkoutView();
    funnel.checkoutView();

    expect(umami.track).toHaveBeenCalledTimes(1);
    expect(umami.track).toHaveBeenCalledWith('checkout_view', undefined);
  });

  it('form_start se envia una sola vez con el primer campo tocado', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.formStart('full_name');
    funnel.formStart('email');

    expect(umami.track).toHaveBeenCalledTimes(1);
    expect(umami.track).toHaveBeenCalledWith('form_start', { field: 'full_name' });
  });

  it('submit lleva la moneda; bold_open y bold_close no llevan datos', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.submit('USD');
    funnel.boldOpen();
    funnel.boldClose();

    expect(umami.track.mock.calls).toEqual([
      ['submit', { currency: 'USD' }],
      ['bold_open', undefined],
      ['bold_close', undefined],
    ]);
  });

  it('video_play se envia una vez por cada reproduccion iniciada', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.videoPlay();
    funnel.videoPlay();

    expect(umami.track.mock.calls).toEqual([
      ['video_play', undefined],
      ['video_play', undefined],
    ]);
  });

  it('video_complete se envia una vez por cada video terminado', async () => {
    const { umami, funnel } = await stubProviders();

    funnel.videoComplete();
    funnel.videoComplete();

    expect(umami.track.mock.calls).toEqual([
      ['video_complete', undefined],
      ['video_complete', undefined],
    ]);
  });

  it('el reproductor del hero dispara video_play al abrir y al volver a ver, y video_complete al terminar', async () => {
    const { umami, funnel } = await stubProviders();
    const { createHeroVideoPlayer } = await import('../../src/lib/hero-video-player');
    const video = Object.assign(new EventTarget(), {
      currentTime: 0,
      duration: Number.NaN,
      paused: true,
      muted: true,
      play: () => {
        video.paused = false;
        video.dispatchEvent(new Event('play'));
      },
      pause: () => {},
    });
    const element = () => Object.assign(new EventTarget(), { dataset: {}, hidden: true, setAttribute() {}, style: { setProperty() {} }, focus() {} });
    const dialog = Object.assign(new EventTarget(), { open: false, showModal() { this.open = true; }, close() { this.open = false; } });
    const card = element();
    const player = createHeroVideoPlayer(
      { video, dialog, card, surface: element(), closeButton: element(), progress: element(), endScreen: element(), replayButton: element(), ctaButton: element(), labels: { play: '', pause: '' } } as never,
      { onStart: funnel.videoPlay, onEnded: funnel.videoComplete },
    );

    card.dispatchEvent(new Event('click'));
    await Promise.resolve();
    video.dispatchEvent(new Event('ended'));
    player.replay();
    await Promise.resolve();
    video.dispatchEvent(new Event('ended'));

    expect(umami.track.mock.calls.map(([name]) => name)).toEqual(['video_play', 'video_complete', 'video_play', 'video_complete']);
  });

  it('Clarity recibe solo el nombre del evento', async () => {
    const { clarity, funnel } = await stubProviders();

    funnel.submit('COP');

    expect(clarity).toHaveBeenCalledWith('event', 'submit');
  });

  it('ningun evento lleva datos personales', async () => {
    const { umami, clarity, funnel } = await stubProviders();

    funnel.ctaClick('hero');
    funnel.checkoutView();
    funnel.formStart('full_name');
    funnel.submit('COP');
    funnel.boldOpen();
    funnel.boldClose();
    funnel.videoPlay();
    funnel.videoComplete();

    const sent = JSON.stringify([...umami.track.mock.calls, ...clarity.mock.calls]);
    personal.forEach((value) => expect(sent).not.toContain(value));
    const keys = umami.track.mock.calls.flatMap(([, data]) => Object.keys(data ?? {}));
    expect(new Set(keys)).toEqual(new Set(['origin', 'field', 'currency']));
  });
});
