import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(path.join(import.meta.dirname, '../../src/pages/servicios/[slug].astro'), 'utf8').replace(/\r\n/g, '\n');

const orderOf = (marks: string[]) =>
  marks.map((mark) => {
    const index = page.indexOf(mark);
    expect(index, mark).toBeGreaterThan(-1);
    return index;
  });

describe('plantilla de servicio: orden de las secciones', () => {
  it('Squai One va de Hero a Inscripcion con el video entre Logros y Datos clave', () => {
    const order = orderOf([
      '<OneHero',
      '<AudienceFit',
      '<OneRequirements',
      '<OneOutcomes',
      '<VideoSection',
      '<OneKeyFacts',
      '<Syllabus',
      '<HowItWorks',
      '<OneMarquee',
      '<OneTeam',
      '<OneTestimonials',
      '<Checkout',
      '<Faq',
    ]);

    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('Grow y Learn conservan su orden', () => {
    const order = orderOf(['<ServiceHero', '<ServicePayback', '<ServiceBento', '<ServiceCapabilities', 'data-open-modal', '<Faq']);

    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
