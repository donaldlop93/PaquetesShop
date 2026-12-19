import { isDateOnlyString } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDateOnly(value: string): Date {
  if (!isDateOnlyString(value)) throw new Error(`Invalid date: ${value}`);
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function inclusiveDays(start: Date, end: Date): number {
  return Math.floor((end.getTime() - start.getTime()) / DAY_MS) + 1;
}

function differenceDays(start: Date, end: Date): number {
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / DAY_MS));
}

export function calculateVacationBalance(input: {
  hireDate: string;
  asOfDate: string;
  vacationDaysTaken: string | number;
}) {
  const daysWorked = differenceDays(parseDateOnly(input.hireDate), parseDateOnly(input.asOfDate));
  const accrued = roundHalfUp(toDecimal(daysWorked).div(30).mul('2.5'));
  const taken = roundHalfUp(input.vacationDaysTaken);
  return {
    daysWorked,
    accruedDays: accrued.toFixed(2),
    takenDays: taken.toFixed(2),
    balanceDays: roundHalfUp(accrued.minus(taken)).toFixed(2),
  };
}

export function calculateSeverance(input: {
  hireDate: string;
  asOfDate: string;
  monthlySalaryNio?: string | number;
}) {
  const totalDays = differenceDays(parseDateOnly(input.hireDate), parseDateOnly(input.asOfDate));
  const fullYears = Math.floor(totalDays / 360);
  const remainderDays = totalDays % 360;
  let rawDays: ReturnType<typeof toDecimal>;
  if (fullYears < 3) {
    rawDays = toDecimal(fullYears).mul(30).plus(toDecimal(remainderDays).div(360).mul(30));
  } else if (fullYears < 6) {
    rawDays = toDecimal(90)
      .plus(toDecimal(fullYears - 3).mul(20))
      .plus(toDecimal(remainderDays).div(360).mul(20));
  } else {
    rawDays = toDecimal(150);
  }
  const capped = rawDays.gt(150) ? toDecimal(150) : rawDays;
  const days = roundHalfUp(capped);
  const amountNio =
    input.monthlySalaryNio === undefined
      ? null
      : roundHalfUp(toDecimal(input.monthlySalaryNio).div(30).mul(days)).toFixed(2);
  return { totalDays, fullYears, days: days.toFixed(2), amountNio };
}

export function calculateAguinaldoAccrued(input: { monthlySalaryNio: string | number; asOfDate: string }) {
  const asOf = parseDateOnly(input.asOfDate);
  const year = asOf.getUTCFullYear();
  const month = asOf.getUTCMonth() + 1;
  const currentPeriodStart = new Date(Date.UTC(year, 11, 1)); // Dec 1 current year
  const periodStart = month === 12 ? currentPeriodStart : new Date(Date.UTC(year - 1, 11, 1));
  const periodEnd = new Date(Date.UTC(periodStart.getUTCFullYear() + 1, 10, 30)); // Nov 30 next year
  const effectiveEnd = asOf.getTime() > periodEnd.getTime() ? periodEnd : asOf;
  const daysInPeriod = Math.min(360, Math.max(0, inclusiveDays(periodStart, effectiveEnd)));
  const accrued = roundHalfUp(toDecimal(input.monthlySalaryNio).div(360).mul(daysInPeriod));
  return {
    periodStart: formatDateOnly(periodStart),
    periodEnd: formatDateOnly(periodEnd),
    daysInPeriod,
    accruedNio: accrued.toFixed(2),
  };
}

export type NumericValue = string | number | { toString(): string };

function numeric(value: NumericValue): ReturnType<typeof toDecimal> {
  return toDecimal(typeof value === 'object' ? value.toString() : value);
}

export interface PayrollConfigRates {
  inssEmployeeRate: NumericValue;
  inssEmployerRate: NumericValue;
  inatecRate: NumericValue;
  inssSalaryCapNio?: NumericValue | null;
  minWageNio?: NumericValue | null;
  irBracketsJson: unknown;
}

export function calculateInss(input: { grossNio: string | number; config: PayrollConfigRates }) {
  const gross = roundHalfUp(input.grossNio);
  const cap = input.config.inssSalaryCapNio;
  const capped =
    cap !== null && cap !== undefined && numeric(cap).gt(0) && gross.gt(numeric(cap)) ? numeric(cap) : gross;
  const contributionBase = roundHalfUp(capped);
  const employee = roundHalfUp(contributionBase.mul(numeric(input.config.inssEmployeeRate)));
  const employer = roundHalfUp(contributionBase.mul(numeric(input.config.inssEmployerRate)));
  const inatec = roundHalfUp(gross.mul(numeric(input.config.inatecRate)));
  const minWage = input.config.minWageNio;
  const minimumWageWarning =
    minWage !== null && minWage !== undefined && numeric(minWage).gt(0) && gross.lt(numeric(minWage));
  return {
    grossNio: gross.toFixed(2),
    contributionBaseNio: contributionBase.toFixed(2),
    employeeNio: employee.toFixed(2),
    employerNio: employer.toFixed(2),
    inatecNio: inatec.toFixed(2),
    minimumWageWarning,
  };
}

interface IrBracket {
  upTo: number | null;
  rate: number;
  base: number;
}

function parseBrackets(value: unknown): IrBracket[] {
  const raw = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const record = item as Record<string, unknown>;
      const upTo = record.upTo === null || record.upTo === undefined ? null : Number(record.upTo);
      const rate = Number(record.rate);
      const base = Number(record.base);
      if ((upTo !== null && !Number.isFinite(upTo)) || !Number.isFinite(rate) || !Number.isFinite(base)) return null;
      return { upTo, rate, base };
    })
    .filter((item): item is IrBracket => item !== null)
    .sort((a, b) => (a.upTo ?? Number.POSITIVE_INFINITY) - (b.upTo ?? Number.POSITIVE_INFINITY));
}

export function calculateIrAnnual(input: { annualTaxableNio: NumericValue; brackets: unknown }): string {
  const annual = roundHalfUp(numeric(input.annualTaxableNio));
  if (annual.lte(0)) return '0.00';
  const brackets = parseBrackets(input.brackets);
  if (brackets.length === 0) throw new Error('IR_BRACKETS_INVALID');
  let previousLimit = toDecimal(0);
  for (const bracket of brackets) {
    const upper = bracket.upTo === null ? null : toDecimal(bracket.upTo);
    if (upper === null || annual.lte(upper)) {
      const taxableExcess = annual.minus(previousLimit);
      const tax = toDecimal(bracket.base).plus(taxableExcess.gt(0) ? taxableExcess.mul(bracket.rate) : 0);
      return roundHalfUp(tax).toFixed(2);
    }
    previousLimit = upper;
  }
  return '0.00';
}

export function calculateIrMonthly(input: { grossNio: string | number; config: PayrollConfigRates }): string {
  const inss = calculateInss(input);
  const annualTaxable = roundHalfUp(toDecimal(input.grossNio).minus(inss.employeeNio).mul(12));
  const annualTax = roundHalfUp(calculateIrAnnual({ annualTaxableNio: annualTaxable, brackets: input.config.irBracketsJson }));
  return roundHalfUp(annualTax.div(12)).toFixed(2);
}

export function normalizePayrollBrackets(value: unknown): unknown {
  return parseBrackets(value);
}
