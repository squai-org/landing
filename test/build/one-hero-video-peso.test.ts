import { statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(import.meta.dirname, '../..');
const limiteBytes = 25 * 1024 * 1024;

describe('Video del hero de Squai One', () => {
  it('el MP4 publicado pesa menos de 25 MiB', () => {
    const { size } = statSync(path.join(root, 'public/video/squai-one-hero.mp4'));

    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(limiteBytes);
  });

  it('el poster existe como entrada del pipeline de imagenes', () => {
    const { size } = statSync(path.join(root, 'src/assets/one/hero-poster.jpg'));

    expect(size).toBeGreaterThan(0);
  });
});
