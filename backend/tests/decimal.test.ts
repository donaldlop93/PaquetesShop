import { describe, expect, it } from 'vitest';
import { mulRound, roundHalfUp, toDecimal } from '../src/utils/decimal';

describe('decimal utils', () => {
  it('convierte strings y numeros sin float directo', () => {
    expect(toDecimal('0.1').plus('0.2').toString()).toBe('0.3');
  });
  it('redondea half-up a 2 decimales', () => {
    expect(roundHalfUp('10.005').toString()).toBe('10.01');
    expect(roundHalfUp('-10.005').toString()).toBe('-10.01');
  });
  it('calcula flete exacto 1.45 lb x 6.50 = 9.43', () => {
    expect(mulRound('1.45', '6.50').toFixed(2)).toBe('9.43');
  });
});
