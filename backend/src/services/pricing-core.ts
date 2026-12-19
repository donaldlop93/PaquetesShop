import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export type PricingCurrency = 'USD' | 'NIO';

export interface PricingInput {
  weightLb: string | number;
  ratePerLb: string | number;
  currency: PricingCurrency;
  taxRate: string | number;
  isTaxable: boolean;
  isSpecialArticle: boolean;
  specialArticleFee: string | number;
  discountPercent: string | number;
  exchangeRate: string | number;
}

export interface PricingResult {
  weightLb: string;
  ratePerLb: string;
  billableWeightLb: string;
  currency: PricingCurrency;
  exchangeRateUsed: string;
  freightOriginal: string;
  specialFeeOriginal: string;
  discountPercent: string;
  discountAmountOriginal: string;
  subtotalOriginal: string;
  taxOriginal: string;
  totalOriginal: string;
  freightNio: string;
  specialFeeNio: string;
  discountAmountNio: string;
  subtotalNio: string;
  taxNio: string;
  totalNio: string;
  freightUsd: string;
  specialFeeUsd: string;
  discountAmountUsd: string;
  subtotalUsd: string;
  taxUsd: string;
  totalUsd: string;
}

export class PricingInputError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'PricingInputError';
  }
}

function fixed(value: ReturnType<typeof toDecimal>, scale: number): string {
  return roundHalfUp(value, scale).toFixed(scale);
}

export function calculatePricing(input: PricingInput): PricingResult {
  if (input.currency !== 'USD' && input.currency !== 'NIO') {
    throw new PricingInputError('INVALID_CURRENCY');
  }

  let weight: ReturnType<typeof toDecimal>;
  let ratePerLb: ReturnType<typeof toDecimal>;
  let taxRate: ReturnType<typeof toDecimal>;
  let specialFee: ReturnType<typeof toDecimal>;
  let discountPercent: ReturnType<typeof toDecimal>;
  let exchangeRate: ReturnType<typeof toDecimal>;
  try {
    weight = toDecimal(input.weightLb);
    ratePerLb = toDecimal(input.ratePerLb);
    taxRate = toDecimal(input.taxRate);
    specialFee = toDecimal(input.specialArticleFee);
    discountPercent = toDecimal(input.discountPercent);
    exchangeRate = toDecimal(input.exchangeRate);
  } catch {
    throw new PricingInputError('INVALID_NUMBER');
  }

  if (!weight.isFinite() || weight.lte(0) || weight.gt(5000)) {
    throw new PricingInputError('INVALID_WEIGHT');
  }
  if (!ratePerLb.isFinite() || ratePerLb.lt(0)) {
    throw new PricingInputError('INVALID_TARIFF_RATE');
  }
  if (!taxRate.isFinite() || taxRate.lt(0) || taxRate.gt(1)) {
    throw new PricingInputError('INVALID_TAX_RATE');
  }
  if (!specialFee.isFinite() || specialFee.lt(0)) {
    throw new PricingInputError('INVALID_SPECIAL_FEE');
  }
  if (!discountPercent.isFinite() || discountPercent.lt(0) || discountPercent.gt(100)) {
    throw new PricingInputError('INVALID_DISCOUNT_PERCENT');
  }
  if (!exchangeRate.isFinite() || exchangeRate.lte(0)) {
    throw new PricingInputError('INVALID_EXCHANGE_RATE');
  }

  const weightRounded = roundHalfUp(weight, 4);
  const rateRounded = roundHalfUp(ratePerLb, 4);
  const exchangeRounded = roundHalfUp(exchangeRate, 4);
  const discountPercentRounded = roundHalfUp(discountPercent, 2);
  const specialFeeRounded = roundHalfUp(input.isSpecialArticle ? specialFee : toDecimal(0), 2);

  const freightOrig = roundHalfUp(weightRounded.times(rateRounded), 2);
  const discountOrig = roundHalfUp(freightOrig.times(discountPercentRounded).div(100), 2);
  const subtotalOrig = roundHalfUp(freightOrig.minus(discountOrig).plus(specialFeeRounded), 2);
  const taxOrig = input.isTaxable ? roundHalfUp(subtotalOrig.times(taxRate), 2) : toDecimal(0);
  const totalOrig = roundHalfUp(subtotalOrig.plus(taxOrig), 2);

  let freightUsd: ReturnType<typeof toDecimal>;
  let specialFeeUsd: ReturnType<typeof toDecimal>;
  let discountAmountUsd: ReturnType<typeof toDecimal>;
  let subtotalUsd: ReturnType<typeof toDecimal>;
  let taxUsd: ReturnType<typeof toDecimal>;
  let totalUsd: ReturnType<typeof toDecimal>;
  let freightNio: ReturnType<typeof toDecimal>;
  let specialFeeNio: ReturnType<typeof toDecimal>;
  let discountAmountNio: ReturnType<typeof toDecimal>;
  let subtotalNio: ReturnType<typeof toDecimal>;
  let taxNio: ReturnType<typeof toDecimal>;
  let totalNio: ReturnType<typeof toDecimal>;

  if (input.currency === 'USD') {
    freightUsd = freightOrig;
    specialFeeUsd = specialFeeRounded;
    discountAmountUsd = discountOrig;
    subtotalUsd = subtotalOrig;
    taxUsd = taxOrig;
    totalUsd = totalOrig;

    freightNio = roundHalfUp(freightUsd.times(exchangeRounded), 2);
    specialFeeNio = roundHalfUp(specialFeeUsd.times(exchangeRounded), 2);
    discountAmountNio = roundHalfUp(discountAmountUsd.times(exchangeRounded), 2);
    subtotalNio = roundHalfUp(subtotalUsd.times(exchangeRounded), 2);
    taxNio = roundHalfUp(taxUsd.times(exchangeRounded), 2);
    totalNio = roundHalfUp(subtotalNio.plus(taxNio), 2);
  } else {
    freightNio = freightOrig;
    specialFeeNio = specialFeeRounded;
    discountAmountNio = discountOrig;
    subtotalNio = subtotalOrig;
    taxNio = taxOrig;
    totalNio = totalOrig;

    freightUsd = roundHalfUp(freightNio.div(exchangeRounded), 2);
    specialFeeUsd = roundHalfUp(specialFeeNio.div(exchangeRounded), 2);
    discountAmountUsd = roundHalfUp(discountAmountNio.div(exchangeRounded), 2);
    subtotalUsd = roundHalfUp(subtotalNio.div(exchangeRounded), 2);
    taxUsd = roundHalfUp(taxNio.div(exchangeRounded), 2);
    totalUsd = roundHalfUp(subtotalUsd.plus(taxUsd), 2);
  }

  return {
    weightLb: weightRounded.toFixed(4),
    ratePerLb: rateRounded.toFixed(4),
    billableWeightLb: weightRounded.toFixed(4),
    currency: input.currency,
    exchangeRateUsed: exchangeRounded.toFixed(4),
    freightOriginal: fixed(freightOrig, 2),
    specialFeeOriginal: fixed(specialFeeRounded, 2),
    discountPercent: discountPercentRounded.toFixed(2),
    discountAmountOriginal: fixed(discountOrig, 2),
    subtotalOriginal: fixed(subtotalOrig, 2),
    taxOriginal: fixed(taxOrig, 2),
    totalOriginal: fixed(totalOrig, 2),
    freightNio: fixed(freightNio, 2),
    specialFeeNio: fixed(specialFeeNio, 2),
    discountAmountNio: fixed(discountAmountNio, 2),
    subtotalNio: fixed(subtotalNio, 2),
    taxNio: fixed(taxNio, 2),
    totalNio: fixed(totalNio, 2),
    freightUsd: fixed(freightUsd, 2),
    specialFeeUsd: fixed(specialFeeUsd, 2),
    discountAmountUsd: fixed(discountAmountUsd, 2),
    subtotalUsd: fixed(subtotalUsd, 2),
    taxUsd: fixed(taxUsd, 2),
    totalUsd: fixed(totalUsd, 2),
  };
}
