import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const envExamplePath = resolve(import.meta.dirname, '..', '..', '.env.example');

const requiredKeys = [
  'APP_DOMAIN',
  'BRAND_NAME',
  'POSTGRES_DB',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'DATABASE_URL',
  'JWT_SECRET',
  'BASE_CURRENCY',
  'PORT',
  'UPLOAD_DIR',
  'UPLOAD_SIGNING_SECRET',
  'RECEIPT_TOKEN_SECRET',
  'WHATSAPP_ENABLED',
  'META_GRAPH_VERSION',
  'META_PHONE_NUMBER_ID',
  'META_WABA_ID',
  'META_ACCESS_TOKEN',
  'META_APP_SECRET',
  'META_WEBHOOK_VERIFY_TOKEN',
  'CARGOTRACK_BASE_URL',
  'CARGOTRACK_API_KEY',
  'CARGOTRACK_AGENT_ID',
  'CARGOTRACK_ACCOUNT_CONFIRM_URL',
  'CARGOTRACK_WEBHOOK_SECRET',
  'CARGOTRACK_ALLOW_SCRAPE_FALLBACK',
] as const;

const secretKeys = [
  'POSTGRES_PASSWORD',
  'JWT_SECRET',
  'UPLOAD_SIGNING_SECRET',
  'RECEIPT_TOKEN_SECRET',
  'META_ACCESS_TOKEN',
  'META_APP_SECRET',
  'META_WEBHOOK_VERIFY_TOKEN',
  'CARGOTRACK_API_KEY',
  'CARGOTRACK_WEBHOOK_SECRET',
] as const;

function parseEnvExample(content: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
    values.set(key, value);
  }
  return values;
}

describe('.env.example', () => {
  it('declara todas las variables del handoff y deja vacíos los secretos', () => {
    const values = parseEnvExample(readFileSync(envExamplePath, 'utf8'));

    for (const key of requiredKeys) {
      expect(values.has(key), `falta ${key}`).toBe(true);
    }
    for (const key of secretKeys) {
      expect(values.get(key), `${key} debe estar vacío en .env.example`).toBe('');
    }
  });

  it('no contiene valores con apariencia de secreto', () => {
    const content = readFileSync(envExamplePath, 'utf8');
    const values = parseEnvExample(content);
    const secretLike = /(eyJ[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|[A-Za-z0-9+/=]{32,})/;

    for (const [key, value] of values) {
      expect(secretLike.test(value), `${key} parece contener un secreto`).toBe(false);
    }
  });

  it('fija defaults no secretos y bloquea el scraping en producción', () => {
    const values = parseEnvExample(readFileSync(envExamplePath, 'utf8'));

    expect(values.get('POSTGRES_DB')).toBe('paqueteria_erp');
    expect(values.get('POSTGRES_USER')).toBe('erp_app');
    expect(values.get('BASE_CURRENCY')).toBe('NIO');
    expect(values.get('PORT')).toBe('3000');
    expect(values.get('UPLOAD_DIR')).toBe('/app/uploads');
    expect(values.get('META_GRAPH_VERSION')).toBe('v21.0');
    expect(values.get('CARGOTRACK_BASE_URL')).toBe('https://gc.cargotrack.net/appl2.0/auto/api.asp');
    expect(values.get('CARGOTRACK_ALLOW_SCRAPE_FALLBACK')).toBe('false');
    expect(values.get('CARGOTRACK_ACCOUNT_CONFIRM_URL')).toBe(
      'https://paquetes.shop/api/v1/webhooks/cargotrack-account',
    );
  });

  it('mantiene DATABASE_URL alineada con compose y documenta URL-encoding de la contraseña', () => {
    const content = readFileSync(envExamplePath, 'utf8');
    const values = parseEnvExample(content);
    expect(values.get('DATABASE_URL')).toBe(
      'postgresql://erp_app:<password>@postgres:5432/paqueteria_erp?connection_limit=15&pool_timeout=20',
    );
    expect(content).toMatch(/URL-encode|caracteres especiales/i);
  });
});
