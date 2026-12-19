import { describe, expect, it } from 'vitest';
import { haversineDistanceMeters } from '../src/utils/haversine';
import {
  calculateAguinaldoAccrued,
  calculateInss,
  calculateIrAnnual,
  calculateIrMonthly,
  calculateSeverance,
  calculateVacationBalance,
} from '../src/services/mitrab.service';

const config = {
  inssEmployeeRate: '0.0700',
  inssEmployerRate: '0.2150',
  inatecRate: '0.0200',
  inssSalaryCapNio: '50000.00',
  minWageNio: '10000.00',
  irBracketsJson: [
    { upTo: 100000, rate: 0, base: 0 },
    { upTo: 200000, rate: 0.15, base: 0 },
    { upTo: 350000, rate: 0.2, base: 15000 },
    { upTo: 500000, rate: 0.25, base: 45000 },
    { upTo: null, rate: 0.3, base: 82500 },
  ],
};

describe('haversine distance', () => {
  it('returns zero for the same point and ~111 km for one degree of latitude', () => {
    expect(haversineDistanceMeters(13.0919, -86.0, 13.0919, -86.0)).toBe(0);
    const distance = haversineDistanceMeters(13.0, -86.0, 14.0, -86.0);
    expect(distance).toBeGreaterThan(110000);
    expect(distance).toBeLessThan(112000);
  });
});

describe('MITRAB benefits engine', () => {
  it('accrues vacation at 2.5 days per 30 worked days and subtracts taken days', () => {
    const result = calculateVacationBalance({
      hireDate: '2026-01-01',
      asOfDate: '2026-04-01',
      vacationDaysTaken: '2.00',
    });
    expect(result.daysWorked).toBe(90);
    expect(result.accruedDays).toBe('7.50');
    expect(result.balanceDays).toBe('5.50');
  });

  it('caps Art. 45 severance at 150 days and prorates fractions over 360 days', () => {
    expect(calculateSeverance({ hireDate: '2023-01-01', asOfDate: '2025-12-16' }).days).toBe('90.00');
    expect(calculateSeverance({ hireDate: '2022-01-01', asOfDate: '2026-01-01' }).days).toBe('111.17');
    expect(calculateSeverance({ hireDate: '2021-01-01', asOfDate: '2025-12-06' }).days).toBe('130.00');
    expect(calculateSeverance({ hireDate: '2021-01-01', asOfDate: '2026-01-01' }).days).toBe('131.44');
    expect(calculateSeverance({ hireDate: '2020-01-01', asOfDate: '2026-01-01' }).days).toBe('150.00');
    const fraction = calculateSeverance({ hireDate: '2022-07-02', asOfDate: '2026-01-01' });
    expect(Number(fraction.days)).toBeGreaterThan(100);
    expect(Number(fraction.days)).toBeLessThan(110);
    expect(calculateSeverance({ hireDate: '2026-01-01', asOfDate: '2026-07-01' }).days).toBe('15.08');
  });

  it('calculates aguinaldo for the legal Dec 1-Nov 30 period and caps at one salary', () => {
    const partial = calculateAguinaldoAccrued({ monthlySalaryNio: '30000.00', asOfDate: '2026-05-31' });
    expect(partial.periodStart).toBe('2025-12-01');
    expect(partial.periodEnd).toBe('2026-11-30');
    expect(partial.daysInPeriod).toBe(182);
    expect(partial.accruedNio).toBe('15166.67');
    const full = calculateAguinaldoAccrued({ monthlySalaryNio: '30000.00', asOfDate: '2026-11-30' });
    expect(full.daysInPeriod).toBe(360);
    expect(full.accruedNio).toBe('30000.00');
  });

  it('applies INSS cap and INATEC on gross salary', () => {
    const capped = calculateInss({ grossNio: '60000.00', config });
    expect(capped.contributionBaseNio).toBe('50000.00');
    expect(capped.employeeNio).toBe('3500.00');
    expect(capped.employerNio).toBe('10750.00');
    expect(capped.inatecNio).toBe('1200.00');
    expect(capped.minimumWageWarning).toBe(false);
    const low = calculateInss({ grossNio: '8000.00', config });
    expect(low.employeeNio).toBe('560.00');
    expect(low.minimumWageWarning).toBe(true);
  });

  it('calculates progressive annual IR and monthly withholding', () => {
    expect(calculateIrAnnual({ annualTaxableNio: '89280.00', brackets: config.irBracketsJson })).toBe('0.00');
    expect(calculateIrAnnual({ annualTaxableNio: '223200.00', brackets: config.irBracketsJson })).toBe('19640.00');
    expect(calculateIrAnnual({ annualTaxableNio: '600000.00', brackets: config.irBracketsJson })).toBe('112500.00');
    expect(calculateIrMonthly({ grossNio: '20000.00', config })).toBe('1636.67');
    expect(calculateIrMonthly({ grossNio: '8000.00', config })).toBe('0.00');
    expect(() => calculateIrAnnual({ annualTaxableNio: '200000.00', brackets: [] })).toThrow('IR_BRACKETS_INVALID');
  });
});
