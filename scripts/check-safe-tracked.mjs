#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';

const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .map((p) => p.replaceAll('\\', '/'));

const infractions = [];

function forbiddenReason(file) {
  const lower = file.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (lower === 'prototipo' || lower.startsWith('prototipo/')) return 'carpeta prototipo/ no versionada';
  if (lower.split('/').includes('.aistudio')) return 'carpeta .aistudio/ no versionada';
  if (base.includes('api_key_')) return 'captura/archivo con API_KEY';
  if (base.includes('factura-') && base.endsWith('.pdf')) return 'factura de ejemplo sensible';
  const envTemplates = new Set(['.env.example', '.env.test.example']);
  if (base.startsWith('.env') && !envTemplates.has(base)) return 'archivo .env distinto de plantillas permitidas';
  if (base === 'ai_studio_code (6).txt') return 'archivo fuente local no versionado';
  return null;
}

for (const file of paths) {
  const reason = forbiddenReason(file);
  if (reason) infractions.push(`${file} — ${reason}`);
}

const mustIgnore = 'prototipo/public/assets/aistudio/API_KEY_189707b3.jpg';
const ignored = spawnSync('git', ['check-ignore', '-q', '--', mustIgnore], { stdio: 'ignore' });
if (ignored.status !== 0) {
  infractions.push(`${mustIgnore} — no está ignorado por .gitignore`);
}

if (infractions.length > 0) {
  console.error('FAIL: rutas prohibidas o no ignoradas:');
  for (const item of infractions) console.error(`  - ${item}`);
  process.exit(1);
}

console.log(`PASS: ${paths.length} archivos rastreados; sin rutas sensibles; ${mustIgnore} ignorado.`);
