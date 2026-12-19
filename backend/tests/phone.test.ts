import { describe, expect, it } from 'vitest';
import { normalizeNicaraguaPhone } from '../src/utils/phone';

describe('normalizeNicaraguaPhone', () => {
  it.each([
    ['8888-8888', '50588888888'],
    ['+505 8888 8888', '50588888888'],
    ['50588888888', '50588888888'],
    ['(505) 8888-8888', '50588888888'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeNicaraguaPhone(input)).toBe(expected);
  });

  it.each(['', '8888888', '777777777777', 'abc', '+1 305 555 0100'])('rejects invalid phone %s', (input) => {
    expect(() => normalizeNicaraguaPhone(input)).toThrowError(expect.objectContaining({ status: 422, code: 'INVALID_PHONE' }));
  });
});
