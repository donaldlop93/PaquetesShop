import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..', '..');
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8');
const composePath = 'deploy/coolify/docker-compose.yml';
const envExamplePath = 'deploy/coolify/.env.example';

describe('Coolify lab deployment contract', () => {
  it('defines postgres, backend and frontend with RAM limits and healthchecks', () => {
    expect(existsSync(resolve(root, composePath))).toBe(true);
    const compose = read(composePath);

    for (const service of ['  postgres:', '  backend:', '  frontend:']) {
      expect(compose).toContain(service);
    }
    expect(compose).not.toContain('  gateway:');
    expect(compose).toContain('mem_limit: 1024m');
    expect(compose).toContain('mem_limit: 640m');
    expect(compose).toContain('mem_limit: 64m');
    expect(compose.match(/healthcheck:/g)?.length).toBe(3);
  });

  it('builds backend and frontend from repo root using the existing Dockerfiles', () => {
    const compose = read(composePath);

    expect(compose).toMatch(/build:\s*\n\s*context: \.\.\/\.\.\s*\n\s*dockerfile: backend\/Dockerfile/);
    expect(compose).toMatch(/build:\s*\n\s*context: \.\.\/\.\.\s*\n\s*dockerfile: frontend\/Dockerfile/);
  });

  it('publishes only the frontend on loopback and keeps postgres without public ports', () => {
    const compose = read(composePath);
    const postgresBlock = compose.split('  postgres:')[1].split('\n  backend:')[0];
    const frontendBlock = compose.split('  frontend:')[1].split('\nvolumes:')[0];

    expect(frontendBlock).toContain('127.0.0.1:8088:80');
    expect(frontendBlock).toContain('[::1]:8088:80');
    expect(postgresBlock).not.toContain('ports:');
    expect(compose.split('  backend:')[1].split('  frontend:')[0]).not.toContain('ports:');
    expect(compose).not.toMatch(/0\.0\.0\.0:80|"80:80"|'80:80'|443:443/);
  });

  it('derives public URLs and keeps the Prisma pool contract', () => {
    const compose = read(composePath);

    expect(compose).toContain('CORS_ORIGIN: https://${APP_DOMAIN}');
    expect(compose).toContain('PUBLIC_TRACKING_BASE_URL: https://${APP_DOMAIN}/rastreo');
    expect(compose).toContain('connection_limit=15&pool_timeout=20');
    expect(compose).toContain('NODE_OPTIONS: --max-old-space-size=448');
  });

  it('serves the SPA and proxies the API through the frontend nginx', () => {
    const nginx = read('frontend/nginx.conf');

    expect(existsSync(resolve(root, 'deploy/coolify/Caddyfile'))).toBe(false);
    expect(nginx).toMatch(/location \/api\/ \{[\s\S]*proxy_pass http:\/\/backend:3000;/);
    expect(nginx).toMatch(/location \/ \{[\s\S]*try_files \$uri \$uri\/ \/index\.html;/);
  });

  it('uses IPv4 loopback in healthchecks so Alpine wget does not fail on ::1', () => {
    const compose = read(composePath);
    const tests = [...compose.matchAll(/^\s+test: \[.*$/gm)].map((match) => match[0]);
    const httpTests = tests.filter((line) => line.includes('wget') || line.includes('fetch'));

    expect(tests).toHaveLength(3);
    expect(httpTests).toHaveLength(2);
    for (const line of httpTests) {
      expect(line).toContain('127.0.0.1');
      expect(line).not.toContain('http://localhost');
    }
  });

  it('ships a safe environment template with no real secrets', () => {
    expect(existsSync(resolve(root, envExamplePath))).toBe(true);
    const env = read(envExamplePath);

    for (const expected of [
      'APP_DOMAIN=paquetesshop.rinconmix.store',
      'POSTGRES_PASSWORD=',
      'JWT_SECRET=',
      'UPLOAD_SIGNING_SECRET=',
      'RECEIPT_TOKEN_SECRET=',
      'CARGOTRACK_API_KEY=',
      'CARGOTRACK_WEBHOOK_SECRET=',
    ]) {
      expect(env).toContain(expected);
    }
  });
});
