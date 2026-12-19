import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { parseEnv } from '../src/config/env';

const root = resolve(import.meta.dirname, '..', '..');
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8');
const JWT_SECRET = 'test-secret-0123456789-0123456789-0123456789';

describe('auth configuration contract', () => {
  it('requires JWT_SECRET in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production', PORT: '3000' })).toThrow(/Invalid environment/);
  });

  it('accepts a long JWT_SECRET and 8h-12h expiry', () => {
    expect(
      parseEnv({ NODE_ENV: 'production', PORT: '3000', JWT_SECRET, JWT_EXPIRES_IN: '12h' }),
    ).toEqual({
      NODE_ENV: 'production',
      PORT: 3000,
      JWT_SECRET,
      JWT_EXPIRES_IN: '12h',
      UPLOAD_DIR: '/app/uploads',
      OVERAGE_INCOME_HOLD_DAYS: 30,
    });
  });

  it('rejects short secrets and expiry values outside 8h-12h', () => {
    expect(() => parseEnv({ JWT_SECRET: 'short' })).toThrow(/Invalid environment/);
    expect(() => parseEnv({ JWT_SECRET, JWT_EXPIRES_IN: '7h' })).toThrow(/Invalid environment/);
    expect(() => parseEnv({ JWT_SECRET, JWT_EXPIRES_IN: '13h' })).toThrow(/Invalid environment/);
  });

  it('keeps the health endpoint independent from auth options', async () => {
    const response = await request(createApp()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('ships JWT settings in both compose files and env templates', () => {
    for (const composePath of ['docker-compose.yml', 'deploy/coolify/docker-compose.yml']) {
      expect(read(composePath)).toContain('JWT_SECRET: ${JWT_SECRET}');
      expect(read(composePath)).toContain('JWT_EXPIRES_IN: ${JWT_EXPIRES_IN:-8h}');
    }
    for (const envPath of ['.env.example', 'deploy/coolify/.env.example']) {
      expect(existsSync(resolve(root, envPath))).toBe(true);
      expect(read(envPath)).toContain('JWT_EXPIRES_IN=8h');
    }
  });
});
