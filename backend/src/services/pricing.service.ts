import type { PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { resolveExchangeRate } from './exchange-rate.service.js';
import { calculatePricing, PricingInputError, type PricingResult } from './pricing-core.js';

export interface QuoteShipmentInput {
  tariffId: string;
  weightLb: string | number;
  customerId?: string | null;
  isSpecialArticle?: boolean;
  referenceDate?: string;
}

export interface ShipmentQuote extends PricingResult {
  tariff: {
    id: string;
    code: string;
    name: string;
    modality: string;
    currency: 'USD' | 'NIO';
    ratePerLb: string;
    taxRate: string;
    specialArticleFee: string;
    isTaxable: boolean;
  };
  customerId: string | null;
  discountRuleId: string | null;
  discountScope: 'CUSTOMER' | 'TARIFF' | null;
  exchangeRateDate: string;
  rateStaleAlert: boolean;
}

export async function quoteShipment(
  prisma: PrismaClient,
  input: QuoteShipmentInput,
): Promise<ShipmentQuote> {
  const tariff = await prisma.tariff.findUnique({ where: { id: input.tariffId } });
  if (!tariff) throw new HttpError(404, 'TARIFF_NOT_FOUND');
  if (!tariff.isActive) throw new HttpError(422, 'TARIFF_INACTIVE');

  const customerId = input.customerId ?? null;
  if (customerId) {
    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');
  }

  const discountRules = await prisma.discountRule.findMany({
    where: {
      active: true,
      OR: [
        ...(customerId ? [{ scope: 'CUSTOMER' as const, targetId: customerId }] : []),
        { scope: 'TARIFF' as const, targetId: tariff.id },
      ],
    },
    orderBy: { updatedAt: 'desc' },
  });

  const customerRule = customerId
    ? discountRules.find((rule) => rule.scope === 'CUSTOMER' && rule.targetId === customerId)
    : undefined;
  const tariffRule = discountRules.find(
    (rule) => rule.scope === 'TARIFF' && rule.targetId === tariff.id,
  );
  const appliedRule = customerRule ?? tariffRule ?? null;
  const discountScope = appliedRule ? (customerRule ? 'CUSTOMER' : 'TARIFF') : null;

  if (appliedRule && (appliedRule.percent.lt(0) || appliedRule.percent.gt(100))) {
    throw new HttpError(422, 'INVALID_DISCOUNT_RULE');
  }

  const resolvedRate = await resolveExchangeRate(prisma, input.referenceDate);
  const currency = tariff.currency === 'NIO' ? 'NIO' : 'USD';

  let pricing: PricingResult;
  try {
    pricing = calculatePricing({
      weightLb: input.weightLb,
      ratePerLb: tariff.ratePerLb.toFixed(4),
      currency,
      taxRate: tariff.taxRate.toFixed(4),
      isTaxable: tariff.isTaxable,
      isSpecialArticle: input.isSpecialArticle ?? false,
      specialArticleFee: tariff.specialArticleFee.toFixed(2),
      discountPercent: appliedRule ? appliedRule.percent.toFixed(2) : '0',
      exchangeRate: resolvedRate.exchangeRate.officialRate.toFixed(4),
    });
  } catch (error) {
    if (error instanceof PricingInputError) throw new HttpError(422, error.code);
    throw error;
  }

  return {
    ...pricing,
    tariff: {
      id: tariff.id,
      code: tariff.code,
      name: tariff.name,
      modality: tariff.modality,
      currency,
      ratePerLb: tariff.ratePerLb.toFixed(4),
      taxRate: tariff.taxRate.toFixed(4),
      specialArticleFee: tariff.specialArticleFee.toFixed(2),
      isTaxable: tariff.isTaxable,
    },
    customerId,
    discountRuleId: appliedRule?.id ?? null,
    discountScope,
    exchangeRateDate: resolvedRate.exchangeRate.rateDate.toISOString().slice(0, 10),
    rateStaleAlert: resolvedRate.rateStaleAlert,
  };
}
