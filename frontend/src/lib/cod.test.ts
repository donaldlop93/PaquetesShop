import { describe, expect, it } from 'vitest';
import { codDueForStop, codPendingBalance, codPendingOnly } from './cod';

const codShipment = {
  paymentMode: 'COD',
  totalBaseNio: '100.00',
  paidBaseNio: '20.00',
  codAmountNio: '300.00',
  codCollectedNio: '50.00',
};

describe('cod amounts', () => {
  it('sums pending freight and pending COD for COD shipments', () => {
    expect(codPendingBalance(codShipment)).toBe(330);
  });

  it('returns pending freight only for non-COD shipments', () => {
    expect(codPendingBalance({ ...codShipment, paymentMode: 'FREIGHT_COLLECT' })).toBe(80);
  });

  it('clamps overpaid freight and COD to zero', () => {
    expect(
      codPendingBalance({ ...codShipment, paidBaseNio: '150.00', codCollectedNio: '400.00' }),
    ).toBe(0);
  });

  it('returns COD pending only for COD shipments', () => {
    expect(codPendingOnly(codShipment)).toBe(250);
    expect(codPendingOnly({ ...codShipment, paymentMode: 'PREPAID' })).toBe(0);
  });

  it('adds delivery fee for COD and uses totalBaseNio for non-COD due', () => {
    expect(codDueForStop(codShipment, '25.00')).toBe(355);
    expect(codDueForStop({ ...codShipment, paymentMode: 'PREPAID' }, '25.00')).toBe(100);
  });
});
