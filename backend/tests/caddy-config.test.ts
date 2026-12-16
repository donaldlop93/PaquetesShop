import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const caddyfilePath = resolve(import.meta.dirname, '..', '..', 'Caddyfile');
const caddyfile = readFileSync(caddyfilePath, 'utf8');

describe('Caddyfile', () => {
  it('usa el dominio parametrizable y sirve www con redirección permanente', () => {
    expect(caddyfile).toContain('{$APP_DOMAIN}');
    expect(caddyfile).toMatch(/www\.\{\$APP_DOMAIN\}[\s\S]*redir\s+https:\/\/\{\$APP_DOMAIN\}\{uri\}\s+301/);
  });

  it('enruta API al backend y el resto al frontend', () => {
    expect(caddyfile).toMatch(/handle\s+\/api\/\*[\s\S]*reverse_proxy\s+backend:3000/);
    expect(caddyfile).toMatch(/handle\s+\{[\s\S]*reverse_proxy\s+frontend:80/);
  });

  it('aplica cabeceras de seguridad y límite de cuerpo', () => {
    expect(caddyfile).toContain('Strict-Transport-Security');
    expect(caddyfile).toContain('X-Content-Type-Options');
    expect(caddyfile).toContain('X-Frame-Options');
    expect(caddyfile).toContain('Referrer-Policy');
    expect(caddyfile).toMatch(/request_body\s*\{[\s\S]*max_size\s+15MB/);
  });
});
