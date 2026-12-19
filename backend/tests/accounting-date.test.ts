import { describe, expect, it } from 'vitest';
import {
  dateOnlyToUtcDate,
  formatDateOnly,
  isDateOnlyString,
  nicaraguaToday,
  periodBounds,
  periodCodeFor,
} from '../src/utils/accounting-date';

describe('accounting date helpers', () => {
  it('validates real calendar date-only strings', () => {
    expect(isDateOnlyString('2026-12-18')).toBe(true);
    expect(isDateOnlyString('2024-02-29')).toBe(true);
    expect(isDateOnlyString('2026-02-30')).toBe(false);
    expect(isDateOnlyString('2026-13-01')).toBe(false);
    expect(isDateOnlyString('2026-1-1')).toBe(false);
  });

  it('converts date-only strings to UTC midnight and back', () => {
    const date = dateOnlyToUtcDate('2026-12-18');
    expect(date.toISOString()).toBe('2026-12-18T00:00:00.000Z');
    expect(formatDateOnly(date)).toBe('2026-12-18');
    expect(() => dateOnlyToUtcDate('2026-02-30')).toThrow(RangeError);
  });

  it('resolves today in Nicaragua time zone', () => {
    expect(nicaraguaToday(new Date('2026-12-19T05:30:00.000Z'))).toBe('2026-12-18');
    expect(nicaraguaToday(new Date('2026-12-19T06:00:00.000Z'))).toBe('2026-12-19');
  });

  it('derives period code and UTC month bounds', () => {
    expect(periodCodeFor(new Date('2026-12-31T23:59:59.000Z'))).toBe('2026-12');
    const february = periodBounds('2026-02');
    expect(formatDateOnly(february.startDate)).toBe('2026-02-01');
    expect(formatDateOnly(february.endDate)).toBe('2026-02-28');
    const leap = periodBounds('2024-02');
    expect(formatDateOnly(leap.endDate)).toBe('2024-02-29');
    expect(() => periodBounds('2026-13')).toThrow(RangeError);
  });
});
