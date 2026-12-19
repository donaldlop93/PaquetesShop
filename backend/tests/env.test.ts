import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';

describe('parseEnv', () => {
  it('usa defaults de desarrollo y puerto 3000', () => {
    expect(parseEnv({})).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      JWT_EXPIRES_IN: '8h',
      UPLOAD_DIR: '/app/uploads',
      OVERAGE_INCOME_HOLD_DAYS: 30,
    });
  });

  it('acepta NODE_ENV y PORT válidos', () => {
    expect(
      parseEnv({
        NODE_ENV: 'production',
        PORT: '8080',
        JWT_SECRET: 'test-secret-0123456789-0123456789-0123456789',
      }),
    ).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      JWT_SECRET: 'test-secret-0123456789-0123456789-0123456789',
      JWT_EXPIRES_IN: '8h',
      UPLOAD_DIR: '/app/uploads',
      OVERAGE_INCOME_HOLD_DAYS: 30,
    });
  });

  it('rechaza puertos inválidos', () => {
    expect(() => parseEnv({ PORT: '0' })).toThrow(/Invalid environment/);
    expect(() => parseEnv({ PORT: 'abc' })).toThrow(/Invalid environment/);
  });
});
