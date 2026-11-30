import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dist = path.join(import.meta.dirname, '../../dist');
const page = (file: string) => readFile(path.join(dist, file), 'utf8');

describe('sin boton de pausa en el HTML construido', () => {
  it.each(['index.html', 'servicios/squai-one.html', 'servicios/squai-grow.html', 'servicios/squai-learn.html'])(
    '%s no trae el boton de pausa',
    async (file) => {
      const html = await page(file);
      expect(html).not.toContain('data-motion-toggle');
      expect(html).not.toContain('motion-toggle');
    },
  );
});
