import { describe, expect, it } from 'vitest';
import { createHeroVideoPlayer } from '../../src/lib/hero-video-player';

class FakeVideo extends EventTarget {
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  muted = true;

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

  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }

  focus() {
    this.focused = true;
  }
}

const labels = { play: 'Ver video', pause: 'Pausar video' };

const setup = () => {
  const parts = { video: new FakeVideo(), dialog: new FakeDialog(), card: new FakeElement(), surface: new FakeElement(), closeButton: new FakeElement(), progress: new FakeElement(), labels };
  const player = createHeroVideoPlayer(parts);
  return { ...parts, player };
};

const click = (target: EventTarget) => target.dispatchEvent(new Event('click'));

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

    click(dialog);
    expect(dialog.open).toBe(false);
  });

  it('si el navegador bloquea la reproduccion queda en pausa sin romper', async () => {
    const { video, card, surface } = setup();
    video.play = () => Promise.reject(new Error('NotAllowedError'));

    click(card);
    await Promise.resolve();

    expect(surface.dataset.state).toBe('paused');
    expect(surface.attributes['aria-label']).toBe(labels.play);
  });

  it('avisa al empezar cada apertura y al terminar el video', () => {
    const video = new FakeVideo();
    const dialog = new FakeDialog();
    const card = new FakeElement();
    const events: string[] = [];
    const player = createHeroVideoPlayer(
      { video, dialog, card, surface: new FakeElement(), closeButton: new FakeElement(), progress: new FakeElement(), labels },
      { onStart: () => events.push('start'), onEnded: () => events.push('ended') },
    );

    click(card);
    video.dispatchEvent(new Event('ended'));
    player.replay();

    expect(events).toEqual(['start', 'ended', 'start']);
    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
  });
});
