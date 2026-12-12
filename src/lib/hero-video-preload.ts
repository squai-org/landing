export interface PreloadableVideo {
  preload: string;
}

export interface RangeRequestInit {
  headers: Record<string, string>;
  priority: 'low';
}

export interface HeroVideoPreloadOptions {
  video: PreloadableVideo;
  src: string;
  bytes: number;
  fetcher: (url: string, init: RangeRequestInit) => Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>;
  saveData: boolean;
}

export const preloadHeroVideo = async ({ video, src, bytes, fetcher, saveData }: HeroVideoPreloadOptions): Promise<void> => {
  if (saveData) return;
  await fetcher(src, { headers: { Range: `bytes=0-${bytes - 1}` }, priority: 'low' })
    .then((response) => response.arrayBuffer())
    .catch(() => undefined);
  if (video.preload === 'none') video.preload = 'metadata';
};
