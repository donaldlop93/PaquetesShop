import PDFDocument from 'pdfkit';

export interface ShipmentPdfInput {
  trackingCode: string;
  status: string;
  modality: string;
  description: string;
  declaredWeightLb: string;
  verifiedWeightLb: string | null;
  currency: string;
  subtotalOriginal: string;
  discountPercent: string;
  discountAmountNio: string;
  taxOriginal: string;
  totalOriginal: string;
  totalBaseNio: string;
  paidBaseNio: string;
  createdAt: string;
  warehouseReceiptNumber?: string | null;
  customerName?: string | null;
  deliveredAt?: string | null;
  receivedByName?: string | null;
  brandName?: string;
}

export function generateShipmentPdf(input: ShipmentPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const delivered = input.status === 'ENTREGADO';
    const title = delivered ? 'Comprobante de pago / Factura interna' : 'Estado de cuenta / Pre-liquidacion';
    const brand = input.brandName ?? process.env.BRAND_NAME ?? 'Paquetes Jinotega';
    const balance = (Number(input.totalBaseNio) - Number(input.paidBaseNio)).toFixed(2);

    doc.fillColor('#0B1F3A').fontSize(20).font('Helvetica-Bold').text(brand);
    doc.moveDown(0.2);
    doc.fillColor('#5B6B80').fontSize(9).font('Helvetica').text('Comprobante interno de pago. No es factura electronica DGI.');
    doc.moveDown(1.2);
    doc.fillColor('#0B1F3A').fontSize(15).font('Helvetica-Bold').text(title);
    if (!delivered) {
      doc.moveDown(0.3);
      doc.fillColor('#B45309').fontSize(11).font('Helvetica-Bold').text('PENDIENTE DE PAGO');
    }
    doc.moveDown(0.8);

    const rows: Array<[string, string]> = [
      ['Guia', input.trackingCode],
      ['Estado', input.status],
      ['Fecha', input.createdAt.slice(0, 10)],
      ['Cliente', input.customerName ?? 'Publico general'],
      ['Modalidad', input.modality],
      ['Descripcion', input.description],
      ['Peso declarado', `${input.declaredWeightLb} lb`],
      ['Peso verificado', input.verifiedWeightLb ? `${input.verifiedWeightLb} lb` : 'Pendiente en bodega'],
      ['WR', input.warehouseReceiptNumber ?? '—'],
    ];
    if (delivered && input.receivedByName) rows.push(['Recibido por', input.receivedByName]);
    if (delivered && input.deliveredAt) rows.push(['Entregado', input.deliveredAt.slice(0, 10)]);

    for (const [label, value] of rows) {
      doc.fillColor('#5B6B80').fontSize(9).font('Helvetica').text(`${label}:`, { continued: true, width: 140 });
      doc.fillColor('#111827').fontSize(10).font('Helvetica-Bold').text(` ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(0.8);
    doc.fillColor('#0B1F3A').fontSize(11).font('Helvetica-Bold').text('Detalle financiero');
    doc.moveDown(0.3);
    const moneyRows: Array<[string, string]> = [
      [`Subtotal (${input.currency})`, input.subtotalOriginal],
      [`Descuento (${input.discountPercent}%)`, input.discountAmountNio],
      ['IVA', input.taxOriginal],
      [`Total (${input.currency})`, input.totalOriginal],
      ['Total en cordobas', `C$ ${input.totalBaseNio}`],
      ['Pagado', `C$ ${input.paidBaseNio}`],
      ['Saldo pendiente', `C$ ${balance}`],
    ];
    for (const [label, value] of moneyRows) {
      doc.fillColor('#374151').fontSize(10).font('Helvetica').text(label, { continued: true, width: 300 });
      doc.fillColor('#0B1F3A').font('Helvetica-Bold').text(`  ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(1.2);
    doc.fillColor('#5B6B80').fontSize(8).font('Helvetica').text(`Generado: ${new Date().toISOString()}`);
    doc.end();
  });
}
