import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..', '..');
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8');

describe('docker-compose contract', () => {
  it('derives CORS_ORIGIN and PUBLIC_TRACKING_BASE_URL from APP_DOMAIN', () => {
    const compose = read('docker-compose.yml');
    expect(compose).toContain('CORS_ORIGIN: https://${APP_DOMAIN}');
    expect(compose).toContain('PUBLIC_TRACKING_BASE_URL: https://${APP_DOMAIN}/rastreo');
  });

  it('builds DATABASE_URL with the same pool query contract as .env.example', () => {
    const compose = read('docker-compose.yml');
    expect(compose).toContain(
      'DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?connection_limit=15&pool_timeout=20',
    );
  });

  it('keeps the 4 GB memory limits and healthchecks', () => {
    const compose = read('docker-compose.yml');
    expect(compose).toContain('mem_limit: 1024m');
    expect(compose).toContain('mem_limit: 640m');
    expect(compose).toContain('mem_limit: 64m');
    expect(compose).toContain('mem_limit: 128m');
    expect(compose.match(/healthcheck:/g)).toHaveLength(4);
  });
});

describe('Docker build context', () => {
  it('.dockerignore excludes prototype, secrets, dependencies and generated assets', () => {
    const ignorePath = resolve(root, '.dockerignore');
    expect(existsSync(ignorePath), 'falta .dockerignore en la raíz').toBe(true);
    const content = readFileSync(ignorePath, 'utf8');
    for (const pattern of [
      'prototipo',
      '.git',
      '.superpowers',
      '.env',
      '.env.*',
      '**/node_modules',
      '**/dist',
      '**/*.pdf',
      'ai_studio_code*',
    ]) {
      expect(content.split(/\r?\n/), `falta ${pattern}`).toContain(pattern);
    }
  });

  it('backend image includes Prisma schema/migrations and generates the client', () => {
    const dockerfile = read('backend/Dockerfile');
    const prismaCopies = dockerfile.match(/COPY backend\/prisma backend\/prisma/g) ?? [];
    expect(prismaCopies.length).toBeGreaterThanOrEqual(2);
    expect(dockerfile).toMatch(/prisma generate/);
  });
});
