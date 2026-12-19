import type { Currency } from '@prisma/client';

export const PAYMENT_ACCOUNTS: Record<string, { currency: Currency | null; cash: boolean }> = {
  '1101.01': { currency: 'NIO', cash: true },
  '1101.02': { currency: 'USD', cash: true },
  '1102.01': { currency: 'NIO', cash: false },
  '1102.02': { currency: 'USD', cash: false },
  '2101.01': { currency: null, cash: false },
};
