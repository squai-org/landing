import { describe, expect, it } from 'vitest';
import { submitDisabled } from '../../src/lib/form-availability';

const ready = { submitting: false, turnstileOk: true, consentsOk: true };

describe('submitDisabled', () => {
  it('el checkout espera el token de Turnstile', () => {
    expect(submitDisabled('checkout', { ...ready, turnstileOk: false })).toBe(true);
    expect(submitDisabled('checkout', ready)).toBe(false);
  });

  it('el checkout no se bloquea por casillas sin marcar: se validan al enviar', () => {
    expect(submitDisabled('checkout', { ...ready, consentsOk: false })).toBe(false);
  });

  it('el checkout sigue bloqueado durante un envio', () => {
    expect(submitDisabled('checkout', { ...ready, submitting: true })).toBe(true);
  });

  it('los demas formularios siguen exigiendo las casillas', () => {
    expect(submitDisabled('contact', { ...ready, consentsOk: false })).toBe(true);
    expect(submitDisabled('contact', ready)).toBe(false);
  });
});
