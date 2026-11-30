import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { sectionOf } from './content';

const dist = path.join(import.meta.dirname, '../../dist');

describe('pagina de Squai One: inscripcion', () => {
  let signup: string;

  beforeAll(async () => {
    signup = sectionOf(await readFile(path.join(dist, 'servicios/squai-one.html'), 'utf8'), 'inscripcion');
  });

  it('la forma del fondo usa periwinkle-4 opaco', () => {
    const backdrop = /<div class="one-backdrop"[\s\S]*?<\/svg>/.exec(signup)?.[0] ?? '';
    const paths = backdrop.match(/<path[^>]*>/g) ?? [];

    expect(paths.length).toBeGreaterThan(0);
    for (const tag of paths) {
      expect(tag).toContain('fill="#d2d7fc"');
      expect(tag).not.toContain('#e1e4fd');
    }
  });
});
