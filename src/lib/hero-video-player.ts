export interface HeroVideo extends EventTarget {
  currentTime: number;
  duration: number;
  paused: boolean;
  muted: boolean;
  play(): Promise<void> | void;
  pause(): void;
}

export interface HeroVideoDialog extends EventTarget {
  open: boolean;
  showModal(): void;
  close(): void;
}

interface Focusable extends EventTarget {
  focus(): void;
}

interface Surface extends EventTarget {
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
}

interface Hideable extends EventTarget {
  hidden: boolean;
}

interface ProgressBar {
  style: { setProperty(name: string, value: string): void };
}

export interface HeroVideoParts {
  video: HeroVideo;
  dialog: HeroVideoDialog;
  card: Focusable;
  surface: Surface;
  closeButton: EventTarget;
  progress: ProgressBar;
  endScreen: Hideable;
  replayButton: EventTarget;
  ctaButton: EventTarget;
  labels: { play: string; pause: string };
}

export interface HeroVideoHooks {
  onStart?(): void;
  onEnded?(): void;
}

export interface HeroVideoPlayer {
  open(): void;
  close(): void;
  toggle(): void;
  replay(): void;
}

export const createHeroVideoPlayer = (parts: HeroVideoParts, hooks: HeroVideoHooks = {}): HeroVideoPlayer => {
  const { video, dialog, card, surface, closeButton, progress, endScreen, replayButton, ctaButton, labels } = parts;
  let resumable = false;

  const showState = (playing: boolean) => {
    surface.dataset.state = playing ? 'playing' : 'paused';
    surface.setAttribute('aria-label', playing ? labels.pause : labels.play);
  };

  const showProgress = (ratio: number) => progress.style.setProperty('--progress', String(ratio));

  const play = () => {
    Promise.resolve(video.play()).catch(() => showState(false));
  };

  const replay = () => {
    video.currentTime = 0;
    video.muted = false;
    resumable = false;
    showProgress(0);
    endScreen.hidden = true;
    hooks.onStart?.();
    play();
  };

  const open = () => {
    if (!dialog.open) dialog.showModal();
    replay();
  };

  const close = () => dialog.close();

  const toggle = () => {
    if (video.paused) play();
    else video.pause();
  };

  video.addEventListener('play', () => {
    if (resumable) surface.dataset.flash = surface.dataset.flash === 'a' ? 'b' : 'a';
    showState(true);
  });
  video.addEventListener('pause', () => {
    resumable = true;
    showState(false);
  });
  video.addEventListener('timeupdate', () => {
    showProgress(video.duration > 0 ? video.currentTime / video.duration : 0);
  });
  video.addEventListener('ended', () => {
    endScreen.hidden = false;
    hooks.onEnded?.();
  });

  card.addEventListener('click', open);
  surface.addEventListener('click', toggle);
  closeButton.addEventListener('click', close);
  replayButton.addEventListener('click', replay);
  ctaButton.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => {
    video.pause();
    endScreen.hidden = true;
    card.focus();
  });

  endScreen.hidden = true;
  showState(false);

  return { open, close, toggle, replay };
};
