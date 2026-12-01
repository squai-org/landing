import { describe, expect, it } from 'vitest';
import { submitDisabled } from '../../src/lib/form-availability';

const ready = { submitting: false, turnstileOk: true, consentsOk: true, requiresConsents: false };

describe('submitDisabled', () => {
  it('un formulario sin casillas obligatorias espera el token de Turnstile', () => {
    expect(submitDisabled({ ...ready, turnstileOk: false })).toBe(true);
    expect(submitDisabled(ready)).toBe(false);
  });

  it('un formulario sin casillas obligatorias no se bloquea por casillas sin marcar: se validan al enviar', () => {
    expect(submitDisabled({ ...ready, consentsOk: false })).toBe(false);
  });

  it('sigue bloqueado durante un envio', () => {
    expect(submitDisabled({ ...ready, submitting: true })).toBe(true);
  });

  it('un formulario con casillas obligatorias las exige', () => {
    expect(submitDisabled({ ...ready, requiresConsents: true, consentsOk: false })).toBe(true);
    expect(submitDisabled({ ...ready, requiresConsents: true })).toBe(false);
  });
});
