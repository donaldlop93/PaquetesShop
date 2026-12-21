import PDFDocument from 'pdfkit';
import type { SerializedPayrollItem } from './payroll.service.js';

function drawCompanyLogo(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const r = size / 2 - 1.5;
  doc.save();
  doc.circle(cx, cy, r).fillAndStroke('#F7F3EA', '#E8620C');
  doc.lineWidth(2.2).circle(cx, cy, r).stroke('#E8620C');
  const boxX = x + size * 0.42;
  const boxY = y + size * 0.16;
  const w = size * 0.42;
  const h = size * 0.44;
  doc.fillColor('#0A2A43');
  doc.polygon([boxX + w * 0.5, boxY], [boxX + w, boxY + h * 0.25], [boxX + w * 0.5, boxY + h * 0.5], [boxX, boxY + h * 0.25]).fill();
  doc.polygon([boxX, boxY + h * 0.25], [boxX + w * 0.5, boxY + h * 0.5], [boxX + w * 0.5, boxY + h], [boxX, boxY + h * 0.75]).fill();
  doc.polygon([boxX + w * 0.5, boxY + h * 0.5], [boxX + w, boxY + h * 0.25], [boxX + w, boxY + h * 0.75], [boxX + w * 0.5, boxY + h]).fill('#082235');
  doc.lineWidth(2).strokeColor('#E8620C');
  doc.moveTo(x + size * 0.16, y + size * 0.4).lineTo(x + size * 0.34, y + size * 0.4).stroke();
  doc.moveTo(x + size * 0.12, y + size * 0.48).lineTo(x + size * 0.36, y + size * 0.48).stroke();
  doc.moveTo(x + size * 0.18, y + size * 0.56).lineTo(x + size * 0.32, y + size * 0.56).stroke();
  doc.restore();
}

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

    drawCompanyLogo(doc, 48, 42, 48);
    doc.fillColor('#0B1F3A').fontSize(20).font('Helvetica-Bold').text(brand, 104, 48);
    doc.fillColor('#5B6B80').fontSize(9).font('Helvetica').text('Comprobante interno de pago. No es factura electronica DGI.', 104, 74, { width: 420 });
    doc.x = 48;
    doc.y = 110;
    doc.moveDown(0.6);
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

export interface PayslipPdfInput {
  brandName?: string;
  branch: { code: string; name: string };
  periodCode: string;
  startDate: string;
  endDate: string;
  employee: {
    id: string;
    fullName: string;
    nationalId?: string | null;
    inssNumber?: string | null;
    jobTitle?: string | null;
  };
  item: SerializedPayrollItem;
  totals: { gross: string; net: string; employer: string; provisions: string };
}

export function generatePayslipPdf(input: PayslipPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const brand = input.brandName ?? process.env.BRAND_NAME ?? 'Paquetes Jinotega';
    const money = (value: string) => `C$ ${value}`;

    drawCompanyLogo(doc, 48, 42, 48);
    doc.fillColor('#0B1F3A').fontSize(20).font('Helvetica-Bold').text(brand, 104, 48);
    doc.fillColor('#5B6B80').fontSize(9).font('Helvetica').text('Boleta de pago interna - no es factura electronica DGI.', 104, 74, { width: 420 });
    doc.x = 48;
    doc.y = 110;
    doc.moveDown(0.6);
    doc.fillColor('#0B1F3A').fontSize(15).font('Helvetica-Bold').text('Boleta de pago');
    doc.moveDown(0.8);

    const headerRows: Array<[string, string]> = [
      ['Sucursal', `${input.branch.code} - ${input.branch.name}`],
      ['Periodo', `${input.periodCode} (${input.startDate} a ${input.endDate})`],
      ['Empleado', input.employee.fullName],
      ['Cedula', input.employee.nationalId ?? '-'],
      ['INSS', input.employee.inssNumber ?? '-'],
      ['Cargo', input.employee.jobTitle ?? '-'],
    ];
    for (const [label, value] of headerRows) {
      doc.fillColor('#5B6B80').fontSize(9).font('Helvetica').text(`${label}:`, { continued: true, width: 140 });
      doc.fillColor('#111827').fontSize(10).font('Helvetica-Bold').text(` ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(0.8);
    doc.fillColor('#0B1F3A').fontSize(11).font('Helvetica-Bold').text('Devengos');
    doc.moveDown(0.3);
    const earnings: Array<[string, string]> = [
      ['Salario base', money(input.item.baseSalaryNio)],
      ['Comisiones', money(input.item.commissionsNio)],
      ['Bruto', money(input.item.grossIncomeNio)],
    ];
    for (const [label, value] of earnings) {
      doc.fillColor('#374151').fontSize(10).font('Helvetica').text(label, { continued: true, width: 300 });
      doc.fillColor('#0B1F3A').font('Helvetica-Bold').text(`  ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(0.8);
    doc.fillColor('#0B1F3A').fontSize(11).font('Helvetica-Bold').text('Deducciones');
    doc.moveDown(0.3);
    const deductions: Array<[string, string]> = [
      ['INSS laboral', money(input.item.inssEmployeeNio)],
      ['IR', money(input.item.irTaxNio)],
      ['Otras deducciones', money(input.item.otherDeductionsNio)],
      ['Cuentas por cobrar', money(input.item.employeeReceivableDeductionNio)],
      ['Neto a pagar', money(input.item.netPayNio)],
    ];
    for (const [label, value] of deductions) {
      doc.fillColor('#374151').fontSize(10).font('Helvetica').text(label, { continued: true, width: 300 });
      doc.fillColor('#0B1F3A').font('Helvetica-Bold').text(`  ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(0.8);
    doc.fillColor('#0B1F3A').fontSize(11).font('Helvetica-Bold').text('Aportes patronales y provisiones');
    doc.moveDown(0.3);
    const employer: Array<[string, string]> = [
      ['INSS patronal', money(input.item.inssEmployerNio)],
      ['INATEC', money(input.item.inatecNio)],
      ['Vacaciones', money(input.item.vacationProvNio)],
      ['Aguinaldo', money(input.item.aguinaldoProvNio)],
      ['Indemnizacion', money(input.item.severanceProvNio)],
    ];
    for (const [label, value] of employer) {
      doc.fillColor('#374151').fontSize(10).font('Helvetica').text(label, { continued: true, width: 300 });
      doc.fillColor('#0B1F3A').font('Helvetica-Bold').text(`  ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(0.8);
    doc.fillColor('#0B1F3A').fontSize(11).font('Helvetica-Bold').text('Totales de la planilla');
    doc.moveDown(0.3);
    const totals: Array<[string, string]> = [
      ['Bruto total', money(input.totals.gross)],
      ['Neto total', money(input.totals.net)],
      ['Aportes patronales', money(input.totals.employer)],
      ['Provisiones', money(input.totals.provisions)],
    ];
    for (const [label, value] of totals) {
      doc.fillColor('#374151').fontSize(10).font('Helvetica').text(label, { continued: true, width: 300 });
      doc.fillColor('#0B1F3A').font('Helvetica-Bold').text(`  ${value}`);
      doc.moveDown(0.25);
    }

    doc.moveDown(1.2);
    doc.fillColor('#5B6B80').fontSize(8).font('Helvetica').text(`Generado: ${new Date().toISOString()}`);
    doc.end();
  });
}
