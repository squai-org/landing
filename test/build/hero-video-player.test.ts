import { describe, expect, it } from 'vitest';
import { createHeroVideoPlayer } from '../../src/lib/hero-video-player';

class FakeVideo extends EventTarget {
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  muted = true;
  preload = 'none';

  play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
}

class FakeDialog extends EventTarget {
  open = false;

  showModal() {
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  }
}

class FakeElement extends EventTarget {
  dataset: Record<string, string | undefined> = {};
  attributes: Record<string, string> = {};
  style = { values: {} as Record<string, string>, setProperty(name: string, value: string) { this.values[name] = value; } };
  focused = false;
  focusOptions: unknown;
  hidden = true;
  inert = false;

  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }

  focus(options?: unknown) {
    this.focused = true;
    this.focusOptions = options;
  }
}

const labels = { play: 'Ver video', pause: 'Pausar video' };

const setup = () => {
  const parts = {
    video: new FakeVideo(),
    dialog: new FakeDialog(),
    card: new FakeElement(),
    surface: new FakeElement(),
    closeButton: new FakeElement(),
    progress: new FakeElement(),
    endScreen: new FakeElement(),
    replayButton: new FakeElement(),
    ctaButton: new FakeElement(),
    labels,
  };
  const player = createHeroVideoPlayer(parts);
  return { ...parts, player };
};

const click = (target: EventTarget) => target.dispatchEvent(new Event('click'));

const eventAt = (type: string, target: EventTarget) => {
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: target });
  return event;
};

describe('reproductor del video del hero', () => {
  it('tocar la tarjeta abre el dialogo y reproduce desde 0 con sonido', () => {
    const { video, dialog, card } = setup();
    video.currentTime = 12;

    click(card);

    expect(dialog.open).toBe(true);
    expect(video.paused).toBe(false);
    expect(video.muted).toBe(false);
    expect(video.currentTime).toBe(0);
  });

  it('reabrir reinicia desde 0', () => {
    const { video, dialog, card } = setup();
    click(card);
    video.currentTime = 30;
    dialog.close();

    click(card);

    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
  });

  it('tocar la superficie alterna pausa y reproduccion con aria e iconos', () => {
    const { video, card, surface } = setup();
    click(card);
    expect(surface.dataset.state).toBe('playing');
    expect(surface.attributes['aria-label']).toBe(labels.pause);

    click(surface);
    expect(video.paused).toBe(true);
    expect(surface.dataset.state).toBe('paused');
    expect(surface.attributes['aria-label']).toBe(labels.play);

    click(surface);
    expect(video.paused).toBe(false);
    expect(surface.dataset.state).toBe('playing');
    expect(surface.attributes['aria-label']).toBe(labels.pause);
  });

  it('al reanudar destella la pausa y al abrir no', () => {
    const { card, surface } = setup();
    click(card);
    expect(surface.dataset.flash).toBeUndefined();

    click(surface);
    click(surface);
    const first = surface.dataset.flash;
    click(surface);
    click(surface);

    expect(first).toBeDefined();
    expect(surface.dataset.flash).toBeDefined();
    expect(surface.dataset.flash).not.toBe(first);
  });

  it('la barra muestra el avance y vuelve a 0 al reabrir', () => {
    const { video, dialog, card, progress } = setup();
    click(card);
    video.duration = 80;
    video.currentTime = 20;
    video.dispatchEvent(new Event('timeupdate'));
    expect(progress.style.values['--progress']).toBe('0.25');

    dialog.close();
    click(card);
    expect(progress.style.values['--progress']).toBe('0');
  });

  it('la X cierra, pausa y devuelve el foco a la tarjeta', () => {
    const { video, dialog, card, closeButton } = setup();
    click(card);

    click(closeButton);

    expect(dialog.open).toBe(false);
    expect(video.paused).toBe(true);
    expect(card.focused).toBe(true);
  });

  it('Esc cierra el dialogo nativo y tambien pausa', () => {
    const { video, dialog, card } = setup();
    click(card);

    dialog.close();

    expect(video.paused).toBe(true);
    expect(card.focused).toBe(true);
  });

  it('el clic en el fondo cierra y el clic dentro del video no', () => {
    const { dialog, card, surface } = setup();
    click(card);

    surface.dispatchEvent(new Event('click'));
    expect(dialog.open).toBe(true);

    dialog.dispatchEvent(eventAt('pointerdown', dialog));
    dialog.dispatchEvent(eventAt('click', dialog));
    expect(dialog.open).toBe(false);
  });

  it('arrastrar desde el video hasta el fondo no cierra', () => {
    const { dialog, card, surface } = setup();
    click(card);

    dialog.dispatchEvent(eventAt('pointerdown', surface));
    dialog.dispatchEvent(eventAt('click', dialog));

    expect(dialog.open).toBe(true);
  });

  it('un clic en el fondo sin pointerdown propio no cierra', () => {
    const { dialog, card } = setup();
    click(card);

    dialog.dispatchEvent(eventAt('click', dialog));

    expect(dialog.open).toBe(true);
  });

  it('el foco vuelve a la tarjeta sin desplazar la pagina', () => {
    const { dialog, card } = setup();
    click(card);

    dialog.close();

    expect(card.focusOptions).toEqual({ preventScroll: true });
  });

  it('al terminar el foco pasa a Volver a ver y la superficie queda inerte hasta reproducir de nuevo', () => {
    const { video, card, surface, replayButton } = setup();
    click(card);

    video.dispatchEvent(new Event('ended'));
    expect(replayButton.focused).toBe(true);
    expect(surface.inert).toBe(true);

    click(replayButton);
    expect(surface.inert).toBe(false);
  });

  it('cerrar con la pantalla final restaura la superficie', () => {
    const { video, dialog, card, surface } = setup();
    click(card);
    video.dispatchEvent(new Event('ended'));

    dialog.close();

    expect(surface.inert).toBe(false);
  });

  it('si el navegador bloquea la reproduccion queda en pausa sin romper', async () => {
    const { video, card, surface } = setup();
    video.play = () => Promise.reject(new Error('NotAllowedError'));

    click(card);
    await Promise.resolve();

    expect(surface.dataset.state).toBe('paused');
    expect(surface.attributes['aria-label']).toBe(labels.play);
  });

  const withHooks = (play?: () => Promise<void> | void) => {
    const video = new FakeVideo();
    if (play) video.play = play as never;
    const dialog = new FakeDialog();
    const card = new FakeElement();
    const surface = new FakeElement();
    const events: string[] = [];
    const player = createHeroVideoPlayer(
      { video, dialog, card, surface, closeButton: new FakeElement(), progress: new FakeElement(), endScreen: new FakeElement(), replayButton: new FakeElement(), ctaButton: new FakeElement(), labels },
      { onStart: () => events.push('start'), onEnded: () => events.push('ended') },
    );
    return { video, card, surface, events, player };
  };

  it('avisa al empezar cada reproduccion y al terminar el video', async () => {
    const { video, card, events, player } = withHooks();

    click(card);
    await Promise.resolve();
    video.dispatchEvent(new Event('ended'));
    player.replay();
    await Promise.resolve();

    expect(events).toEqual(['start', 'ended', 'start']);
    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
  });

  it('no avisa el inicio antes de que play resuelva', async () => {
    let resolve = () => {};
    const { card, events } = withHooks(() => new Promise<void>((done) => { resolve = done; }));

    click(card);
    expect(events).toEqual([]);

    resolve();
    await Promise.resolve();
    expect(events).toEqual(['start']);
  });

  it('pausar y reanudar no vuelve a avisar el inicio', async () => {
    const { video, card, events } = withHooks();
    click(card);
    await Promise.resolve();

    video.pause();
    video.play();
    await Promise.resolve();

    expect(events).toEqual(['start']);
  });

  it('si play se rechaza no avisa el inicio', async () => {
    const { card, events } = withHooks(() => Promise.reject(new Error('NotAllowedError')));

    click(card);
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([]);
  });

  it('tras un play rechazado, reproducir a mano avisa el inicio una sola vez', async () => {
    const { video, card, surface, events } = withHooks(() => Promise.reject(new Error('NotAllowedError')));
    click(card);
    await Promise.resolve();
    await Promise.resolve();

    video.play = FakeVideo.prototype.play;
    click(surface);
    await Promise.resolve();
    click(surface);
    click(surface);
    await Promise.resolve();

    expect(events).toEqual(['start']);
  });

  it('la pantalla final esta oculta mientras reproduce y aparece al terminar', () => {
    const { video, card, endScreen } = setup();
    expect(endScreen.hidden).toBe(true);

    click(card);
    expect(endScreen.hidden).toBe(true);

    video.dispatchEvent(new Event('ended'));
    expect(endScreen.hidden).toBe(false);
  });

  it('Volver a ver reproduce desde 0 y oculta la pantalla final', () => {
    const { video, card, endScreen, replayButton, progress } = setup();
    click(card);
    video.currentTime = 80;
    video.dispatchEvent(new Event('ended'));

    click(replayButton);

    expect(endScreen.hidden).toBe(true);
    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
    expect(progress.style.values['--progress']).toBe('0');
  });

  it('Inscribirme cierra el dialogo sin reiniciar la pantalla final del siguiente uso', () => {
    const { video, dialog, card, endScreen, ctaButton } = setup();
    click(card);
    video.dispatchEvent(new Event('ended'));

    click(ctaButton);

    expect(dialog.open).toBe(false);
    click(card);
    expect(endScreen.hidden).toBe(true);
  });

  it('cerrar con la pantalla final visible la oculta para la proxima apertura', () => {
    const { video, dialog, card, endScreen } = setup();
    click(card);
    video.dispatchEvent(new Event('ended'));

    dialog.close();

    expect(endScreen.hidden).toBe(true);
  });

  it('no precarga el video mientras nadie muestra intencion de verlo', () => {
    const { video } = setup();

    expect(video.preload).toBe('none');
  });

  it.each(['pointerenter', 'pointerdown', 'focus'])('empieza a precargar el video con %s sobre la tarjeta', (type) => {
    const { video, card } = setup();

    card.dispatchEvent(new Event(type));

    expect(video.preload).toBe('auto');
  });
});
