import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..', '..');
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8');

function parseEnvTemplate(content: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    values.set(match[1], match[2].trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1'));
  }
  return values;
}

describe('CargoTrack portal fallback configuration contract', () => {
  it('declares disabled/empty-safe portal variables in both env templates', () => {
    for (const relativePath of ['.env.example', 'deploy/coolify/.env.example']) {
      const values = parseEnvTemplate(read(relativePath));
      expect(values.get('CARGOTRACK_PORTAL_FALLBACK_ENABLED'), relativePath).toBe('false');
      expect(values.get('CARGOTRACK_PORTAL_BASE_URL'), relativePath).toBe('https://gc.cargotrack.net');
      expect(values.get('CARGOTRACK_PORTAL_COOKIE'), relativePath).toBe('');
    }
  });

  it('maps portal variables into both backend compose services', () => {
    for (const relativePath of ['docker-compose.yml', 'deploy/coolify/docker-compose.yml']) {
      const compose = read(relativePath);
      expect(compose, relativePath).toContain('CARGOTRACK_PORTAL_FALLBACK_ENABLED: ${CARGOTRACK_PORTAL_FALLBACK_ENABLED:-false}');
      expect(compose, relativePath).toContain('CARGOTRACK_PORTAL_BASE_URL: ${CARGOTRACK_PORTAL_BASE_URL:-https://gc.cargotrack.net}');
      expect(compose, relativePath).toContain('CARGOTRACK_PORTAL_COOKIE: ${CARGOTRACK_PORTAL_COOKIE}');
    }
  });

  it('ignores HAR, cookie, storage-state and HTML dump artifacts', () => {
    const lines = read('.gitignore').split(/\r?\n/);
    for (const pattern of ['*.har', 'cookies.json', '*.cookie', 'storage-state.json', 'har/', 'dumps/', '*.dump.html']) {
      expect(lines, `falta ${pattern}`).toContain(pattern);
    }
  });

  it('documents contingency, safe local test, rollback and cookie rotation', () => {
    const docPath = resolve(root, 'docs/manuales/cargotrack-portal-fallback.md');
    expect(existsSync(docPath)).toBe(true);
    const doc = readFileSync(docPath, 'utf8');
    for (const fragment of [
      'CARGOTRACK_PORTAL_FALLBACK_ENABLED',
      'CARGOTRACK_PORTAL_COOKIE',
      'HAR',
      'rollback',
      'rotación',
      'solo lectura',
    ]) {
      expect(doc.toLowerCase()).toContain(fragment.toLowerCase());
    }
  });
});

describe('CargoTrack HAR analyzer', () => {
  it('filters static assets, redacts sensitive headers/query and emits TS/Python templates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cargotrack-har-'));
    const harPath = join(dir, 'synthetic.har');
    try {
      const har = {
        log: {
          version: '1.2',
          entries: [
            {
              request: {
                method: 'GET',
                url: 'https://gc.cargotrack.net/appl2.0/agent/app.js',
                headers: [{ name: 'Cookie', value: 'SYNTH_COOKIE=static-secret' }],
              },
              response: { status: 200, content: { mimeType: 'application/javascript' } },
            },
            {
              request: {
                method: 'GET',
                url: 'https://gc.cargotrack.net/appl2.0/agent/whs.asp?token=query-secret&access_token=access-secret&csrf_token=csrf-query-secret&offset=15',
                headers: [
                  { name: 'Cookie', value: 'SYNTH_COOKIE=request-secret' },
                  { name: 'Authorization', value: 'Bearer bearer-secret' },
                  { name: 'X-CSRF-Token', value: 'csrf-secret' },
                  { name: 'Accept', value: 'text/html' },
                ],
              },
              response: {
                status: 200,
                content: { mimeType: 'text/html' },
                headers: [{ name: 'Set-Cookie', value: 'SYNTH_COOKIE=response-secret; Path=/' }],
              },
            },
            {
              request: {
                method: 'POST',
                url: 'https://gc.cargotrack.net/appl2.0/agent/whs.asp',
                headers: [
                  { name: 'Cookie', value: 'SYNTH_COOKIE=post-secret' },
                  { name: 'Content-Type', value: 'application/x-www-form-urlencoded' },
                ],
                postData: {
                  mimeType: 'application/x-www-form-urlencoded',
                  text: 'warehouse_id=900001&tracking_number=SYNTH-TRK-0001&shipper=&reference=&consignee=&total_pieces=&onhand=',
                },
              },
              response: { status: 200, content: { mimeType: 'text/html' } },
            },
          ],
        },
      };
      writeFileSync(harPath, JSON.stringify(har), 'utf8');

      const result = spawnSync(process.execPath, [resolve(root, 'scripts/analyze-cargotrack-har.mjs'), harPath], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(result.status, result.stderr).toBe(0);
      const output = result.stdout;
      expect(output).toContain('https://gc.cargotrack.net/appl2.0/agent/whs.asp');
      expect(output).not.toContain('app.js');
      expect(output).not.toContain('SYNTH_COOKIE=static-secret');
      expect(output).not.toContain('request-secret');
      expect(output).not.toContain('bearer-secret');
      expect(output).not.toContain('csrf-secret');
      expect(output).not.toContain('response-secret');
      expect(output).not.toContain('post-secret');
      expect(output).not.toContain('query-secret');
      expect(output).not.toContain('access-secret');
      expect(output).not.toContain('csrf-query-secret');
      expect(output).toContain('[REDACTED]');
      expect(output).toContain('fetch(');
      expect(output).toContain('urllib.request');
      expect(output).toMatch(/TypeScript/i);
      expect(output).toMatch(/Python/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
