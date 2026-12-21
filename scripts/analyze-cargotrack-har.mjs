#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SENSITIVE_HEADER = /^(?:authorization|cookie|set-cookie|x-csrf-token|proxy-authorization)$/i;
const SENSITIVE_QUERY = /^(?:token|key|api_key|apikey|session|sessionid|auth|cookie|password|pwd)$/i;
const STATIC_EXT = /\.(?:js|mjs|cjs|css|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|map|webp|avif)$/i;
const STATIC_MIME = /^(?:application\/javascript|text\/javascript|text\/css|image\/|font\/)/i;

export function redactHeaders(headers = []) {
  return (Array.isArray(headers) ? headers : []).map((header) => {
    const name = String(header?.name ?? '');
    return {
      name,
      value: SENSITIVE_HEADER.test(name) ? '[REDACTED]' : String(header?.value ?? ''),
    };
  });
}

export function redactUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl));
    for (const [key, value] of [...url.searchParams.entries()]) {
      if (SENSITIVE_QUERY.test(key)) {
        url.searchParams.set(key, '[REDACTED]');
      } else if (value.length > 200) {
        url.searchParams.set(key, '[TRUNCATED]');
      }
    }
    return url.toString();
  } catch {
    return '[INVALID_URL]';
  }
}

export function isStaticEntry(entry) {
  const url = String(entry?.request?.url ?? '');
  const mime = String(entry?.response?.content?.mimeType ?? '');
  if (STATIC_MIME.test(mime)) return true;
  try {
    return STATIC_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function sanitizedPostFieldNames(entry) {
  const text = entry?.request?.postData?.text;
  if (!text) return [];
  const contentType = String(entry?.request?.postData?.mimeType ?? '');
  if (!contentType.includes('x-www-form-urlencoded')) return [];
  try {
    return [...new URLSearchParams(text).keys()];
  } catch {
    return [];
  }
}

export function analyzeHar(har) {
  const entries = Array.isArray(har?.log?.entries) ? har.log.entries : [];
  const requests = entries
    .filter((entry) => !isStaticEntry(entry))
    .map((entry) => {
      const method = String(entry?.request?.method ?? 'GET').toUpperCase();
      const rawUrl = String(entry?.request?.url ?? '');
      return {
        method,
        url: redactUrl(rawUrl),
        status: Number(entry?.response?.status ?? 0),
        mimeType: String(entry?.response?.content?.mimeType ?? ''),
        requestHeaders: redactHeaders(entry?.request?.headers),
        responseHeaders: redactHeaders(entry?.response?.headers),
        postFieldNames: sanitizedPostFieldNames(entry),
      };
    });

  return {
    requests,
    typescript: renderTypeScriptTemplate(requests),
    python: renderPythonTemplate(requests),
  };
}

function chooseTemplateRequest(requests) {
  return (
    requests.find((request) => request.method === 'POST' && request.url.includes('/appl2.0/agent/whs.asp')) ??
    requests.find((request) => request.method === 'GET' && request.url.includes('/appl2.0/agent/whs_detail.asp')) ??
    requests[0] ??
    null
  );
}

function safeTemplateUrl(request) {
  if (!request) return 'https://gc.cargotrack.net/appl2.0/agent/whs.asp';
  try {
    const url = new URL(request.url);
    url.searchParams.delete('offset');
    return url.toString();
  } catch {
    return 'https://gc.cargotrack.net/appl2.0/agent/whs.asp';
  }
}

function formFieldsFrom(request) {
  const defaults = [
    'warehouse_id',
    'tracking_number',
    'shipper',
    'reference',
    'consignee',
    'total_pieces',
    'onhand',
  ];
  if (!request || request.method !== 'POST') return [];
  const names = request.postFieldNames.length > 0 ? request.postFieldNames : defaults;
  return names.filter((name) => /^[a-zA-Z0-9_]+$/.test(name));
}

function placeholderFor(field) {
  if (field === 'tracking_number') return '<TRACKING_NUMBER>';
  if (field === 'warehouse_id') return '<WAREHOUSE_ID>';
  if (field === 'reference') return '<REFERENCE>';
  return '';
}

function renderTypeScriptTemplate(requests) {
  const selected = chooseTemplateRequest(requests);
  const method = selected?.method ?? 'POST';
  const url = safeTemplateUrl(selected);
  const fields = formFieldsFrom(selected);
  const bodyLines =
    fields.length > 0
      ? `body: new URLSearchParams({\n${fields.map((field) => `    ${field}: '${placeholderFor(field)}',`).join('\n')}\n  }).toString(),`
      : '';
  const headerExtra = method === 'POST' ? "\n    'Content-Type': 'application/x-www-form-urlencoded'," : '';
  return `// Sanitized CargoTrack portal template. Never embed real cookies or credentials.
const cookie = process.env.CARGOTRACK_PORTAL_COOKIE ?? '';
const response = await fetch('${url}', {
  method: '${method}',
  redirect: 'manual',
  headers: {
    Accept: 'text/html,application/xhtml+xml',${headerExtra}
    Cookie: cookie,
  },
${bodyLines ? `  ${bodyLines}\n` : ''}});
const html = await response.text();
console.log(response.status, html.length);`;
}

function renderPythonTemplate(requests) {
  const selected = chooseTemplateRequest(requests);
  const method = selected?.method ?? 'GET';
  const url = safeTemplateUrl(selected);
  const fields = formFieldsFrom(selected);
  const dataLines =
    fields.length > 0
      ? `form = {\n${fields.map((field) => `    "${field}": "${placeholderFor(field)}",`).join('\n')}\n}\npayload = urllib.parse.urlencode(form).encode("utf-8")`
      : 'payload = None';
  return `# Sanitized CargoTrack portal template. Never embed real cookies or credentials.
import os
import urllib.parse
import urllib.request

cookie = os.environ.get("CARGOTRACK_PORTAL_COOKIE", "")
${dataLines}
headers = {
    "Accept": "text/html,application/xhtml+xml",
    "Cookie": cookie,
}
request = urllib.request.Request("${url}", data=payload, headers=headers, method="${method}")
with urllib.request.urlopen(request, timeout=15) as response:
    html = response.read().decode("utf-8", errors="replace")
    print(response.status, len(html))`;
}

export function renderReport(result) {
  const lines = ['=== CargoTrack HAR analysis (sanitized) ===', '', 'Requests:'];
  if (result.requests.length === 0) {
    lines.push('- (no HTML/form requests found)');
  }
  for (const request of result.requests) {
    lines.push(`- ${request.method} ${request.url} -> ${request.status}${request.mimeType ? ` (${request.mimeType})` : ''}`);
    if (request.requestHeaders.length > 0) {
      lines.push(`  request headers: ${request.requestHeaders.map((h) => `${h.name}: ${h.value}`).join(', ')}`);
    }
    if (request.responseHeaders.length > 0) {
      lines.push(`  response headers: ${request.responseHeaders.map((h) => `${h.name}: ${h.value}`).join(', ')}`);
    }
    if (request.postFieldNames.length > 0) {
      lines.push(`  form fields: ${request.postFieldNames.join(', ')}`);
    }
  }
  lines.push('', '=== TypeScript template ===', result.typescript, '', '=== Python template ===', result.python);
  return lines.join('\n');
}

function main() {
  const harPath = process.argv[2];
  if (!harPath) {
    console.error('Uso: node scripts/analyze-cargotrack-har.mjs <archivo.har>');
    process.exit(1);
  }
  const raw = readFileSync(harPath, 'utf8');
  const result = analyzeHar(JSON.parse(raw));
  process.stdout.write(`${renderReport(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
