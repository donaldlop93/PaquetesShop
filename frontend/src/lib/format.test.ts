import { describe, expect, it } from 'vitest';
import {
  canCancelShipments,
  canManageCustomers,
  describeError,
  errandStatusLabel,
  errandStatusTone,
  errandTypeLabel,
  formatDate,
  formatMoney,
  formatTaxPercent,
  ledgerStatusLabel,
  ledgerStatusTone,
  nicaraguaTodayDateOnly,
  shipmentStatusLabel,
  statusTone,
  tenderMethodLabel,
} from './format';

describe('presentation helpers', () => {
  it('formats NIO and USD amounts with fixed two decimals', () => {
    expect(formatMoney('1234.5', 'NIO')).toBe('C$ 1,234.50');
    expect(formatMoney('6.5', 'USD')).toBe('US$ 6.50');
    expect(formatMoney(null, 'NIO')).toBe('C$ 0.00');
  });

  it('formats fractional tax rates as percentages', () => {
    expect(formatTaxPercent('0.1500')).toBe('15%');
    expect(formatTaxPercent('0')).toBe('0%');
  });

  it('formats calendar dates deterministically in Spanish', () => {
    expect(formatDate('2026-12-19T15:30:00.000Z')).toMatch(/19 dic 2026/);
    expect(formatDate('2026-12-19')).toMatch(/19 dic 2026/);
    expect(formatDate(null)).toBe('—');
  });

  it('translates API error codes to Spanish messages', () => {
    expect(describeError(new Error('x'), { INVALID_PHONE: 'Teléfono inválido.' }, 'Fallback')).toBe('Fallback');
    const apiError = Object.assign(new Error('INVALID_PHONE'), { code: 'INVALID_PHONE' });
    expect(describeError(apiError, { INVALID_PHONE: 'Teléfono inválido.' }, 'Fallback')).toBe('Teléfono inválido.');
  });

  it('maps shipment statuses and tones', () => {
    expect(shipmentStatusLabel('EN_PAIS_DESTINO')).toBe('En país de destino');
    expect(statusTone('ENTREGADO')).toBe('success');
    expect(statusTone('ANULADO')).toBe('danger');
    expect(statusTone('EN_TRANSITO')).toBe('info');
  });

  it('enforces role capabilities used by the UI', () => {
    expect(canManageCustomers('ADMIN')).toBe(true);
    expect(canManageCustomers('CONTADOR')).toBe(false);
    expect(canCancelShipments('CAJERO')).toBe(true);
    expect(canCancelShipments('OPERADOR_BODEGA')).toBe(false);
  });

  it('translates tender methods and ledger statuses', () => {
    expect(tenderMethodLabel('CASH_USD')).toBe('Efectivo USD');
    expect(tenderMethodLabel('CHANGE_RETURN')).toBe('Vuelto');
    expect(tenderMethodLabel('CARD_POS')).toBe('Tarjeta / POS');
    expect(tenderMethodLabel('PREPAID_OR_CREDIT')).toBe('Prepagado / crédito');
    expect(tenderMethodLabel('UNKNOWN')).toBe('UNKNOWN');
    expect(ledgerStatusLabel('OPEN')).toBe('Abierta');
    expect(ledgerStatusLabel('PARTIAL')).toBe('Parcial');
    expect(ledgerStatusLabel('OVERDUE')).toBe('Vencida');
    expect(ledgerStatusLabel('PAID')).toBe('Pagada');
    expect(ledgerStatusTone('OVERDUE')).toBe('danger');
    expect(ledgerStatusTone('PAID')).toBe('success');
  });

  it('translates errand types and statuses', () => {
    expect(errandTypeLabel('COMPRA_ENCARGO')).toBe('Compra por encargo');
    expect(errandTypeLabel('TRAMITE_BANCARIO')).toBe('Trámite bancario');
    expect(errandStatusLabel('ASIGNADO')).toBe('Asignado');
    expect(errandStatusLabel('COMPLETADO')).toBe('Completado');
    expect(errandStatusTone('COMPLETADO')).toBe('success');
    expect(errandStatusTone('ANULADO')).toBe('danger');
    expect(errandStatusTone('ASIGNADO')).toBe('warning');
  });

  it('computes the Nicaragua calendar date from a UTC instant', () => {
    expect(nicaraguaTodayDateOnly(new Date('2026-12-20T03:30:00.000Z'))).toBe('2026-12-19');
    expect(nicaraguaTodayDateOnly(new Date('2026-12-20T07:00:00.000Z'))).toBe('2026-12-20');
  });
});
