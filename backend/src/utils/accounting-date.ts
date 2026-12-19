export const NICARAGUA_TIME_ZONE = 'America/Managua';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERIOD_CODE_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isDateOnlyString(value: string): boolean {
  const match = DATE_ONLY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function dateOnlyToUtcDate(value: string): Date {
  if (!isDateOnlyString(value)) {
    throw new RangeError(`Invalid date-only string: ${value}`);
  }
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatDateOnly(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function nicaraguaToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: NICARAGUA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function periodCodeFor(entryDate: Date): string {
  return formatDateOnly(entryDate).slice(0, 7);
}

export function periodBounds(periodCode: string): { startDate: Date; endDate: Date } {
  const match = PERIOD_CODE_RE.exec(periodCode);
  if (!match) {
    throw new RangeError(`Invalid period code: ${periodCode}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return {
    startDate: new Date(Date.UTC(year, month - 1, 1)),
    endDate: new Date(Date.UTC(year, month, 0)),
  };
}
