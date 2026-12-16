import { Decimal } from 'decimal.js';

const MoneyDecimal = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
});

export function toDecimal(value: Decimal.Value): Decimal {
  return new MoneyDecimal(value);
}

export function roundHalfUp(value: Decimal.Value, scale = 2): Decimal {
  return toDecimal(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

export function mulRound(
  value: Decimal.Value,
  multiplier: Decimal.Value,
  scale = 2,
): Decimal {
  return toDecimal(value)
    .times(multiplier)
    .toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}
