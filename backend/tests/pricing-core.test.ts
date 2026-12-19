import { describe, expect, it } from 'vitest';
import { calculatePricing, PricingInputError, type PricingInput } from '../src/services/pricing-core';

const base: PricingInput = {
  weightLb: '1.45',
  ratePerLb: '6.50',
  currency: 'USD',
  taxRate: '0.15',
  isTaxable: false,
  isSpecialArticle: false,
  specialArticleFee: '10.00',
  discountPercent: '0',
  exchangeRate: '36.6243',
};

describe('calculatePricing', () => {
  it('multiplies exact weight without minimum or rounding and default tariff has no tax', () => {
    const result = calculatePricing(base);
    expect(result.weightLb).toBe('1.4500');
    expect(result.billableWeightLb).toBe('1.4500');
    expect(result.freightUsd).toBe('9.43');
    expect(result.taxUsd).toBe('0.00');
    expect(result.totalUsd).toBe('9.43');
    expect(result.totalNio).toBe('345.37');
    expect(result.subtotalUsd).toBe('9.43');
  });

  it('never applies minimums or round-up even for small weights', () => {
    const result = calculatePricing({ ...base, weightLb: '0.13', ratePerLb: '2.50' });
    expect(result.weightLb).toBe('0.1300');
    expect(result.billableWeightLb).toBe('0.1300');
    expect(result.freightUsd).toBe('0.33');
  });

  it('applies 15% tax only when the tariff isTaxable flag is true', () => {
    const result = calculatePricing({ ...base, isTaxable: true });
    expect(result.subtotalUsd).toBe('9.43');
    expect(result.taxUsd).toBe('1.41');
    expect(result.totalUsd).toBe('10.84');
    expect(result.totalNio).toBe('397.01');
  });

  it('applies discount on freight before tax and adds special fee outside the discount', () => {
    const result = calculatePricing({
      ...base,
      weightLb: '10',
      isTaxable: true,
      isSpecialArticle: true,
      specialArticleFee: '10.00',
      discountPercent: '10',
    });
    expect(result.freightUsd).toBe('65.00');
    expect(result.discountAmountUsd).toBe('6.50');
    expect(result.specialFeeUsd).toBe('10.00');
    expect(result.subtotalUsd).toBe('68.50');
    expect(result.taxUsd).toBe('10.28');
    expect(result.totalUsd).toBe('78.78');
  });

  it('supports NIO-denominated tariffs and converts to USD using the exchange rate', () => {
    const result = calculatePricing({
      ...base,
      currency: 'NIO',
      weightLb: '2',
      ratePerLb: '50',
      exchangeRate: '36.6243',
    });
    expect(result.freightOriginal).toBe('100.00');
    expect(result.totalOriginal).toBe('100.00');
    expect(result.totalNio).toBe('100.00');
    expect(result.totalUsd).toBe('2.73');
    expect(result.currency).toBe('NIO');
  });

  it('rejects invalid weight, discount, tax and exchange rate values', () => {
    expect(() => calculatePricing({ ...base, weightLb: '0' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, weightLb: '-1' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, weightLb: '5000.0001' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, discountPercent: '101' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, taxRate: '1.1' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, exchangeRate: '0' })).toThrow(PricingInputError);
    expect(() => calculatePricing({ ...base, specialArticleFee: '-1' })).toThrow(PricingInputError);
  });
});
