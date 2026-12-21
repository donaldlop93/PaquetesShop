const SENSITIVE_KEY = /(cookie|authorization|set-cookie|token|secret|password|csrf|session)/i;

export interface PortalLogSink {
  info(message: unknown): void;
  warn(message: unknown): void;
  error(message: unknown): void;
}

export interface PortalLogger {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

export function sanitizeLogMetadata(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map((item) => sanitizeLogMetadata(item, depth + 1));
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : sanitizeLogMetadata(entry, depth + 1);
    }
    return output;
  }
  if (typeof value === 'string') return redactSensitiveText(value);
  return value;
}

export function redactSensitiveText(text: string): string {
  return text
    .replace(/((?:set-)?cookie\s*:\s*)[^;\r\n]+/gi, '$1[REDACTED]')
    .replace(/(authorization\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/((?:x-csrf-token|token|api_key|session)\s*[:=]\s*)[^\s;,\r\n]+/gi, '$1[REDACTED]')
    .replace(/((?:^|[?&])(?:token|api_key|key|session|auth)=)[^&\s]+/gi, '$1[REDACTED]');
}

export function createPortalLogger(sink: PortalLogSink = console): PortalLogger {
  const write = (level: 'info' | 'warn' | 'error', message: string, metadata?: Record<string, unknown>) => {
    const safeMessage = redactSensitiveText(message);
    const safeMetadata = metadata ? sanitizeLogMetadata(metadata) : undefined;
    if (safeMetadata && typeof safeMetadata === 'object') {
      sink[level]({ message: safeMessage, ...(safeMetadata as Record<string, unknown>) });
    } else {
      sink[level]({ message: safeMessage });
    }
  };
  return {
    info: (message, metadata) => write('info', message, metadata),
    warn: (message, metadata) => write('warn', message, metadata),
    error: (message, metadata) => write('error', message, metadata),
  };
}
