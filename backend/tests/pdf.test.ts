import { describe, expect, it } from 'vitest';
import { generateShipmentPdf } from '../src/services/pdf.service';

const base = {
  trackingCode: 'PJ-AIR-00001',
  status: 'EN_BODEGA_JINOTEGA',
  modality: 'AIR',
  description: 'Paquete de prueba',
  declaredWeightLb: '2.00',
  verifiedWeightLb: '2.25',
  currency: 'USD',
  subtotalOriginal: '14.63',
  discountPercent: '0.00',
  discountAmountNio: '0.00',
  taxOriginal: '0.00',
  totalOriginal: '14.63',
  totalBaseNio: '535.80',
  paidBaseNio: '0.00',
  createdAt: '2026-12-19T12:00:00.000Z',
  warehouseReceiptNumber: 'WR-1',
  customerName: 'Cliente Prueba',
};

describe('shipment PDF generation', () => {
  it('generates a Carta PDF for preliminary and delivered states', async () => {
    const preliminary = await generateShipmentPdf(base);
    expect(preliminary.subarray(0, 5).toString()).toBe('%PDF-');
    expect(preliminary.length).toBeGreaterThan(1000);
    const final = await generateShipmentPdf({
      ...base,
      status: 'ENTREGADO',
      paidBaseNio: '535.80',
      deliveredAt: '2026-12-19T15:00:00.000Z',
      receivedByName: 'Receptor Prueba',
    });
    expect(final.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
