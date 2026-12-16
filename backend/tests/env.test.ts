import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';

describe('parseEnv', () => {
  it('usa defaults de desarrollo y puerto 3000', () => {
    expect(parseEnv({})).toEqual({ NODE_ENV: 'development', PORT: 3000 });
  });

  it('acepta NODE_ENV y PORT válidos', () => {
    expect(parseEnv({ NODE_ENV: 'production', PORT: '8080' })).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
    });
  });

  it('rechaza puertos inválidos', () => {
    expect(() => parseEnv({ PORT: '0' })).toThrow(/Invalid environment/);
    expect(() => parseEnv({ PORT: 'abc' })).toThrow(/Invalid environment/);
  });
});
