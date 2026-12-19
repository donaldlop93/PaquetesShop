import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { generateShipmentPdf } from './pdf.service.js';
import { publicReceipt } from './public.service.js';

function isValidPdf(buffer: Buffer): boolean {
  return buffer.length > 500 && buffer.subarray(0, 5).toString() === '%PDF-';
}

export async function ensureReceiptPdfByToken(prisma: PrismaClient, uploadDir: string, token: string): Promise<{ buffer: Buffer; receiptNumber: string }> {
  const { receipt } = await publicReceipt(prisma, token);
  const safeNumber = receipt.receiptNumber.replace(/[^A-Za-z0-9_-]/g, '_');
  const dir = path.join(uploadDir, 'receipts');
  const filePath = path.join(dir, `${safeNumber}.pdf`);
  try {
    if (fs.existsSync(filePath)) {
      const cached = fs.readFileSync(filePath);
      if (isValidPdf(cached)) return { buffer: cached, receiptNumber: receipt.receiptNumber };
    }
  } catch {
    // regenerate below if cached file cannot be read
  }

  const first = receipt.shipments[0];
  const pdf = await generateShipmentPdf({
    trackingCode: receipt.shipments.map((item) => item.trackingCode).join(', ') || receipt.receiptNumber,
    status: 'ENTREGADO',
    modality: first?.modality ?? 'NATIONAL',
    description: `Comprobante ${receipt.receiptNumber}`,
    declaredWeightLb: first?.weightLb ?? '0.00',
    verifiedWeightLb: first?.weightLb ?? null,
    currency: 'NIO',
    subtotalOriginal: receipt.shipmentTotalBaseNio ?? '0.00',
    discountPercent: '0.00',
    discountAmountNio: '0.00',
    taxOriginal: '0.00',
    totalOriginal: receipt.shipmentTotalBaseNio ?? '0.00',
    totalBaseNio: receipt.shipmentTotalBaseNio ?? '0.00',
    paidBaseNio: receipt.collectedBaseNio ?? '0.00',
    createdAt: receipt.issuedAt,
    receivedByName: receipt.receivedByName,
    deliveredAt: receipt.deliveredAt,
  });
  if (!isValidPdf(pdf)) throw new Error('INVALID_GENERATED_PDF');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, pdf);
  await prisma.deliveryReceipt.updateMany({
    where: { publicToken: token },
    data: { pdfPath: `receipts/${safeNumber}.pdf` },
  });
  return { buffer: pdf, receiptNumber: receipt.receiptNumber };
}
