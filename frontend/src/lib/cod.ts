export interface CodAmounts {
  paymentMode: string;
  totalBaseNio: string;
  paidBaseNio: string;
  codAmountNio: string;
  codCollectedNio: string;
}

export function codPendingBalance(input: CodAmounts): number {
  if (input.paymentMode === 'COD') {
    const freight = Math.max(0, Number(input.totalBaseNio) - Number(input.paidBaseNio));
    const cod = Math.max(0, Number(input.codAmountNio) - Number(input.codCollectedNio));
    return freight + cod;
  }
  return Math.max(0, Number(input.totalBaseNio) - Number(input.paidBaseNio));
}

export function codPendingOnly(input: CodAmounts): number {
  if (input.paymentMode !== 'COD') return 0;
  return Math.max(0, Number(input.codAmountNio) - Number(input.codCollectedNio));
}

export function codDueForStop(input: CodAmounts, deliveryFeeNio: string | number): number {
  if (input.paymentMode === 'COD') {
    return (
      Math.max(0, Number(input.totalBaseNio) - Number(input.paidBaseNio)) +
      Math.max(0, Number(input.codAmountNio) - Number(input.codCollectedNio)) +
      Number(deliveryFeeNio)
    );
  }
  return Number(input.totalBaseNio);
}
