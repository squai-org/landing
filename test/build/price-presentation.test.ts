import { describe, expect, it } from 'vitest';
import { discountedReference, formatAmount, formatPrice, heroChipText, includesVat, offerText, submitLabel, withSignedAmount } from '../../src/lib/price-presentation';
import { fillTemplate } from '../../src/lib/template';

const reference = { COP: 499000, USD: 159 };

describe('Precio de referencia', () => {
  it('se muestra cuando el Precio vigente es menor', () => {
    expect(discountedReference(reference, { COP: 399000, USD: 129 }, 'COP')).toBe(499000);
    expect(discountedReference(reference, { COP: 399000, USD: 129 }, 'USD')).toBe(159);
  });

  it('se oculta cuando el Precio vigente es igual o mayor', () => {
    expect(discountedReference(reference, { COP: 499000 }, 'COP')).toBeUndefined();
    expect(discountedReference(reference, { COP: 599000 }, 'COP')).toBeUndefined();
  });

  it('se oculta si falta el de referencia o el vigente de esa moneda', () => {
    expect(discountedReference({}, { COP: 399000 }, 'COP')).toBeUndefined();
    expect(discountedReference({ COP: 499000 }, { COP: 399000 }, 'USD')).toBeUndefined();
    expect(discountedReference(reference, {}, 'COP')).toBeUndefined();
  });

  it('cada moneda se compara con su propio precio', () => {
    expect(discountedReference(reference, { COP: 399000, USD: 159 }, 'USD')).toBeUndefined();
    expect(discountedReference(reference, { COP: 399000, USD: 159 }, 'COP')).toBe(499000);
  });

  it('rellena las plantillas del contenido', () => {
    expect(fillTemplate('{percent} % de descuento', { percent: '20' })).toBe('20 % de descuento');
    expect(fillTemplate('Hasta el {date}', { date: '15 de diciembre' })).toBe('Hasta el 15 de diciembre');
  });
});

const templates = { discountLabel: '{percent}% de descuento', deadlineLabel: 'hasta el {date}.' };

describe('Formato de precio', () => {
  it('formatea COP con separador de miles y sin decimales', () => {
    expect(formatAmount(1234567)).toBe('$1.234.567');
    expect(formatPrice(399000, 'COP')).toBe('$399.000 COP');
  });

  it('formatea USD con la misma regla', () => {
    expect(formatAmount(148)).toBe('$148');
    expect(formatPrice(148, 'USD')).toBe('$148 USD');
  });
});

describe('Texto de la oferta', () => {
  it('une porcentaje y fecha limite', () => {
    expect(offerText(templates, { percent: 20, deadline: '31 de dic' })).toBe('20% de descuento hasta el 31 de dic.');
  });

  it('omite lo que no hay', () => {
    expect(offerText(templates, { percent: 20 })).toBe('20% de descuento');
    expect(offerText(templates, { deadline: '31 de dic' })).toBe('hasta el 31 de dic.');
    expect(offerText(templates, {})).toBe('');
  });
});

describe('Chip de precio del hero', () => {
  const offer = offerText(templates, { percent: 20, deadline: '31 de dic' });
  const base = { reference: { COP: 499000, USD: 185 }, offer };

  it('con descuento vigente antepone la oferta al precio', () => {
    expect(heroChipText({ ...base, prices: { COP: 399000, USD: 148 }, currency: 'COP' })).toBe(`${offer} ${formatPrice(399000, 'COP')}`);
    expect(heroChipText({ ...base, prices: { COP: 399000, USD: 148 }, currency: 'USD' })).toBe(`${offer} ${formatPrice(148, 'USD')}`);
  });

  it('con descuento vencido en una moneda muestra solo el precio de esa moneda', () => {
    const prices = { COP: 499000, USD: 148 };
    expect(heroChipText({ ...base, prices, currency: 'COP' })).toBe(formatPrice(499000, 'COP'));
    expect(heroChipText({ ...base, prices, currency: 'USD' })).toBe(`${offer} ${formatPrice(148, 'USD')}`);
  });

  it('sin oferta configurada muestra solo el precio', () => {
    expect(heroChipText({ ...base, offer: '', prices: { COP: 399000 }, currency: 'COP' })).toBe(formatPrice(399000, 'COP'));
  });

  it('sin precio en esa moneda no hay chip', () => {
    expect(heroChipText({ ...base, prices: { COP: 399000 }, currency: 'USD' })).toBeUndefined();
  });
});

describe('Texto del boton de envio', () => {
  it('añade el precio de la API en la moneda elegida', () => {
    expect(submitLabel('Reservar', { COP: 399000, USD: 148 }, 'USD')).toBe(`Reservar ${formatPrice(148, 'USD')}`);
  });

  it('usa el monto de la sesion firmada cuando existe', () => {
    expect(submitLabel('Reservar', { COP: 399000 }, 'COP', { amount: 401000, currency: 'COP' })).toBe(`Reservar ${formatPrice(401000, 'COP')}`);
  });

  it('sin precio deja el label tal cual', () => {
    expect(submitLabel('Reservar', {}, 'COP')).toBe('Reservar');
  });
});

describe('Monto de la sesion firmada', () => {
  it('reemplaza el precio de la moneda firmada y deja las demas', () => {
    const prices = { COP: 399000, USD: 148 };

    expect(withSignedAmount(prices, { amount: 401000, currency: 'COP' })).toEqual({ COP: 401000, USD: 148 });
    expect(prices).toEqual({ COP: 399000, USD: 148 });
  });

  it('despues de editar, el label de reservar sigue mostrando el monto firmado', () => {
    const signed = { amount: 401000, currency: 'COP' };
    const prices = withSignedAmount({ COP: 399000 }, signed);

    expect(submitLabel('Reservar', prices, 'COP')).toBe(`Reservar ${formatPrice(401000, 'COP')}`);
  });

  it('agrega la moneda si el catalogo aun no la traia', () => {
    expect(withSignedAmount({}, { amount: 148, currency: 'USD' })).toEqual({ USD: 148 });
  });
});

describe('IVA incluido', () => {
  it('solo aplica al precio en COP', () => {
    expect(includesVat('COP')).toBe(true);
    expect(includesVat('USD')).toBe(false);
  });
});
