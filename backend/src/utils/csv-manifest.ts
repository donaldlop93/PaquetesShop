export type ManifestField =
  | 'trackingCode'
  | 'warehouseReceipt'
  | 'carrierTracking'
  | 'packageNumber'
  | 'labelNumber'
  | 'awbNumber'
  | 'customerName'
  | 'customerPhone'
  | 'modality'
  | 'weightLb'
  | 'description'
  | 'specialFeeUsd'
  | 'paymentMode';

export interface ParsedManifestRow {
  rowNumber: number;
  values: Partial<Record<ManifestField, string>>;
  rawCellCount: number;
}

export interface ParsedManifestCsv {
  headers: ManifestField[];
  columnCount: number;
  rows: ParsedManifestRow[];
}

export const MAX_MANIFEST_ROWS = 2000;

export class ManifestCsvError extends Error {
  constructor(
    public readonly code: 'CSV_INVALID' | 'CSV_TOO_MANY_ROWS',
    public readonly status: number,
  ) {
    super(code);
    this.name = 'ManifestCsvError';
  }
}

const HEADER_ALIASES: Record<string, ManifestField | '__ignore__'> = {
  guia: 'trackingCode',
  guia_pj: 'trackingCode',
  tracking_code: 'trackingCode',
  codigo_pj: 'trackingCode',
  tracking_pj: 'trackingCode',
  wr: 'warehouseReceipt',
  warehouse_receipt: 'warehouseReceipt',
  recibo_bodega: 'warehouseReceipt',
  recibo_miami: 'warehouseReceipt',
  tracking: 'carrierTracking',
  tracking_tienda: 'carrierTracking',
  carrier_tracking: 'carrierTracking',
  tracking_origen: 'carrierTracking',
  package_number: 'packageNumber',
  numero_paquete: 'packageNumber',
  paquete_numero: 'packageNumber',
  package: 'packageNumber',
  label_number: 'labelNumber',
  numero_etiqueta: 'labelNumber',
  etiqueta_numero: 'labelNumber',
  label: 'labelNumber',
  awb: 'awbNumber',
  awb_number: 'awbNumber',
  manifiesto: 'awbNumber',
  bl: 'awbNumber',
  cliente: 'customerName',
  customer: 'customerName',
  customer_name: 'customerName',
  nombre: 'customerName',
  consignatario: 'customerName',
  whatsapp: 'customerPhone',
  telefono: 'customerPhone',
  phone: 'customerPhone',
  celular: 'customerPhone',
  modalidad: 'modality',
  modality: 'modality',
  servicio: 'modality',
  peso: 'weightLb',
  peso_lb: 'weightLb',
  weight: 'weightLb',
  weight_lb: 'weightLb',
  libras: 'weightLb',
  descripcion: 'description',
  description: 'description',
  detalle: 'description',
  contenido: 'description',
  recargo_especial_usd: 'specialFeeUsd',
  special_fee_usd: 'specialFeeUsd',
  especial_usd: 'specialFeeUsd',
  modo_pago: 'paymentMode',
  payment_mode: 'paymentMode',
  iva: '__ignore__',
  iva_15: '__ignore__',
  apply_tax: '__ignore__',
  applytax: '__ignore__',
};

export function normalizeCsvHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s-]+/g, '_');
}

function detectDelimiter(headerLine: string): ',' | ';' {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

function parseRecords(text: string, delimiter: ',' | ';'): string[][] {
  const records: string[][] = [];
  let cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' && current.trim() === '') {
      inQuotes = true;
      current = '';
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = '';
    } else if (ch === '\n') {
      cells.push(current.trim());
      if (!(cells.length === 1 && cells[0] === '')) records.push(cells);
      cells = [];
      current = '';
    } else {
      current += ch;
    }
  }
  if (inQuotes) throw new ManifestCsvError('CSV_INVALID', 400);
  cells.push(current.trim());
  if (!(cells.length === 1 && cells[0] === '')) records.push(cells);
  return records;
}

export function parseManifestCsv(rawText: string): ParsedManifestCsv {
  const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text.trim()) throw new ManifestCsvError('CSV_INVALID', 400);

  const firstLine = text.split('\n', 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const records = parseRecords(text, delimiter);
  if (records.length < 2) throw new ManifestCsvError('CSV_INVALID', 400);

  const headerCells = records[0];
  const mappedHeaders = headerCells.map((header) => {
    const mapped = HEADER_ALIASES[normalizeCsvHeader(header)];
    return mapped === '__ignore__' ? null : (mapped ?? null);
  });
  const headers = mappedHeaders.filter((field): field is ManifestField => field !== null);
  const hasIdentifier = headers.some((field) =>
    ['trackingCode', 'warehouseReceipt', 'carrierTracking', 'packageNumber', 'labelNumber', 'awbNumber'].includes(field),
  );
  if (!headers.includes('weightLb') || !hasIdentifier) {
    throw new ManifestCsvError('CSV_INVALID', 400);
  }

  const rawRows = records.slice(1);
  if (rawRows.length === 0) throw new ManifestCsvError('CSV_INVALID', 400);
  if (rawRows.length > MAX_MANIFEST_ROWS) throw new ManifestCsvError('CSV_TOO_MANY_ROWS', 422);

  const rows: ParsedManifestRow[] = rawRows.map((cells, index) => {
    const values: Partial<Record<ManifestField, string>> = {};
    mappedHeaders.forEach((field, cellIndex) => {
      if (!field) return;
      const value = (cells[cellIndex] ?? '').trim();
      if (value !== '') values[field] = value;
    });
    return { rowNumber: index + 2, values, rawCellCount: cells.length };
  });

  return { headers, columnCount: headerCells.length, rows };
}
