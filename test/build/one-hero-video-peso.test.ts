import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ONE_HERO_VIDEO_SRC } from '../../src/config/one';

const root = path.join(import.meta.dirname, '../..');
const limiteBytes = 25 * 1024 * 1024;
const videoPublicado = path.join(root, 'public', ONE_HERO_VIDEO_SRC);

describe('Video del hero de Squai One', () => {
  it('el MP4 publicado pesa menos de 25 MiB', () => {
    const { size } = statSync(videoPublicado);

    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(limiteBytes);
  });

  it('el nombre del MP4 lleva el hash de su contenido, porque se cachea como immutable', () => {
    const hash = createHash('sha256').update(readFileSync(videoPublicado)).digest('hex').slice(0, 8);

    expect(ONE_HERO_VIDEO_SRC).toBe(`/video/squai-one-hero.${hash}.mp4`);
  });

  it('public/video solo contiene el MP4 vigente', () => {
    expect(readdirSync(path.join(root, 'public/video'))).toEqual([path.basename(ONE_HERO_VIDEO_SRC)]);
  });

  it('el poster existe como entrada del pipeline de imagenes', () => {
    const { size } = statSync(path.join(root, 'src/assets/one/hero-poster.jpg'));

    expect(size).toBeGreaterThan(0);
  });
});
