import { describe, expect, it } from 'vitest';
import { billingFieldsView } from '../../src/lib/billing-fields';

describe('billingFieldsView', () => {
  it('oculta todos los datos de facturacion mientras la casilla no este marcada', () => {
    expect(billingFieldsView(false, 'nit')).toEqual({ document: false, companyName: false });
  });

  it('con la casilla muestra el documento y pide razon social solo para NIT', () => {
    expect(billingFieldsView(true, '')).toEqual({ document: true, companyName: false });
    expect(billingFieldsView(true, 'cc')).toEqual({ document: true, companyName: false });
    expect(billingFieldsView(true, 'foreign_nit')).toEqual({ document: true, companyName: false });
    expect(billingFieldsView(true, 'nit')).toEqual({ document: true, companyName: true });
  });
});
