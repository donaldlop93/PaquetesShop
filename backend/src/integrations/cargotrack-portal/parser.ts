import {
  warehouseDetailSchema,
  warehouseRowSchema,
  type WarehouseDetail,
  type WarehouseEvent,
  type WarehouseRow,
} from './types.js';

export class CargoTrackPortalParseError extends Error {
  readonly code = 'CARGOTRACK_PORTAL_PARSE_ERROR';

  constructor(detail: string) {
    super(`CARGOTRACK_PORTAL_PARSE_ERROR: ${detail}`);
    this.name = 'CargoTrackPortalParseError';
  }
}

interface Cell {
  text: string;
  html: string;
  isHeader: boolean;
}

interface TableRow {
  cells: Cell[];
}

interface ParsedTable {
  rows: TableRow[];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTables(html: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  for (const tableMatch of html.matchAll(tableRe)) {
    const rows: TableRow[] = [];
    const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    for (const rowMatch of tableMatch[1].matchAll(rowRe)) {
      const cells: Cell[] = [];
      const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
      for (const cellMatch of rowMatch[1].matchAll(cellRe)) {
        cells.push({
          text: stripTags(cellMatch[2]),
          html: cellMatch[2],
          isHeader: cellMatch[1].toLowerCase() === 'th',
        });
      }
      if (cells.length > 0) rows.push({ cells });
    }
    if (rows.length > 0) tables.push({ rows });
  }
  return tables;
}

function normalizeHeader(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findColumn(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const exact = normalized.indexOf(target);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const partial = normalized.findIndex((header) => header.includes(target));
    if (partial >= 0) return partial;
  }
  return -1;
}

const LIST_COLUMNS = {
  warehouseId: ['warehouse id', 'warehouse', 'whs id', 'id', 'wr id', 'wr'],
  date: ['date', 'received date', 'warehouse date', 'fecha'],
  consignee: ['consignee', 'consignee name', 'destinatario'],
  pieces: ['pieces', 'total pieces', 'pcs', 'piezas'],
  weightLb: ['weight lb', 'weight (lb)', 'weight', 'peso'],
  chargeableWeightLb: ['chargeable weight', 'chargeable weight lb', 'chargeable wt', 'chargeable'],
  volume: ['volume', 'volumen'],
  value: ['value', 'declared value', 'valor'],
} as const;

function parseNumericOrNull(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed || /^(?:n\/?a|na|none|null|-+|—)$/i.test(trimmed)) return null;
  const normalized = trimmed.replace(/,/g, '');
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function parseIntegerOrNull(text: string): number | null {
  const value = parseNumericOrNull(text);
  if (value === null) return null;
  return Math.trunc(value);
}

function cellAt(row: TableRow, index: number): Cell | null {
  if (index < 0) return null;
  return row.cells[index] ?? null;
}

export function parseWarehouseListHtml(html: string): WarehouseRow[] {
  const tables = parseTables(html);
  for (const table of tables) {
    let headerIndex = -1;
    let columns: Record<keyof typeof LIST_COLUMNS, number> | null = null;

    for (let index = 0; index < table.rows.length; index += 1) {
      const headers = table.rows[index].cells.map((cell) => cell.text);
      const candidate = {
        warehouseId: findColumn(headers, [...LIST_COLUMNS.warehouseId]),
        date: findColumn(headers, [...LIST_COLUMNS.date]),
        consignee: findColumn(headers, [...LIST_COLUMNS.consignee]),
        pieces: findColumn(headers, [...LIST_COLUMNS.pieces]),
        weightLb: findColumn(headers, [...LIST_COLUMNS.weightLb]),
        chargeableWeightLb: findColumn(headers, [...LIST_COLUMNS.chargeableWeightLb]),
        volume: findColumn(headers, [...LIST_COLUMNS.volume]),
        value: findColumn(headers, [...LIST_COLUMNS.value]),
      };
      const matched = Object.values(candidate).filter((column) => column >= 0).length;
      if (candidate.warehouseId >= 0 && matched >= 3) {
        headerIndex = index;
        columns = candidate;
        break;
      }
    }

    if (headerIndex < 0 || !columns) continue;

    const rows: WarehouseRow[] = [];
    for (const row of table.rows.slice(headerIndex + 1)) {
      if (row.cells.every((cell) => !cell.text)) continue;
      const idCell = cellAt(row, columns.warehouseId);
      const idFromLink = idCell?.html.match(/whs_detail\.asp\?id=([A-Za-z0-9_-]+)/i)?.[1] ?? null;
      const warehouseId = (idCell?.text || idFromLink || '').trim();
      if (!warehouseId) {
        throw new CargoTrackPortalParseError('warehouse row is missing warehouseId');
      }
      const parsed = warehouseRowSchema.safeParse({
        warehouseId,
        date: cellAt(row, columns.date)?.text || null,
        consignee: cellAt(row, columns.consignee)?.text ?? '',
        pieces: parseIntegerOrNull(cellAt(row, columns.pieces)?.text ?? ''),
        weightLb: parseNumericOrNull(cellAt(row, columns.weightLb)?.text ?? ''),
        chargeableWeightLb: parseNumericOrNull(cellAt(row, columns.chargeableWeightLb)?.text ?? ''),
        volume: parseNumericOrNull(cellAt(row, columns.volume)?.text ?? ''),
        value: parseNumericOrNull(cellAt(row, columns.value)?.text ?? ''),
      });
      if (!parsed.success) throw new CargoTrackPortalParseError('invalid warehouse row');
      rows.push(parsed.data);
    }
    return rows;
  }
  throw new CargoTrackPortalParseError('warehouse table not found');
}

function extractInputValue(html: string, name: string): string | null {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const nameMatch = tag.match(/\bname\s*=\s*["']([^"']+)["']/i);
    if (!nameMatch || nameMatch[1].toLowerCase() !== name.toLowerCase()) continue;
    const valueMatch = tag.match(/\bvalue\s*=\s*["']([^"']*)["']/i);
    const value = stripTags(valueMatch?.[1] ?? '');
    if (value) return value;
  }
  return null;
}

interface DetailSummary {
  pieces: number | null;
  weightLb: number | null;
  dimensions: string | null;
  status: string;
}

function findDetailSummary(tables: ParsedTable[]): DetailSummary | null {
  for (const table of tables) {
    for (let index = 0; index < table.rows.length; index += 1) {
      const headers = table.rows[index].cells.map((cell) => cell.text);
      const piecesCol = findColumn(headers, ['pieces', 'piezas']);
      const dimensionsCol = findColumn(headers, ['dims', 'dimensions', 'dimensiones']);
      const weightCol = findColumn(headers, ['weight', 'peso']);
      const statusCol = findColumn(headers, ['status', 'estado']);
      if (piecesCol < 0 || weightCol < 0 || (dimensionsCol < 0 && statusCol < 0)) continue;
      const row = table.rows.slice(index + 1).find((candidate) => candidate.cells.some((cell) => cell.text));
      if (!row) continue;
      return {
        pieces: parseIntegerOrNull(cellAt(row, piecesCol)?.text ?? ''),
        weightLb: parseNumericOrNull(cellAt(row, weightCol)?.text ?? ''),
        dimensions: dimensionsCol >= 0 ? cellAt(row, dimensionsCol)?.text || null : null,
        status: statusCol >= 0 ? cellAt(row, statusCol)?.text ?? '' : '',
      };
    }
  }
  return null;
}

function findHeaderlessEvents(tables: ParsedTable[]): WarehouseEvent[] | null {
  const datePattern = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;
  const timePattern = /^\d{1,2}:\d{2}$/;
  for (const table of tables) {
    const parsed: WarehouseEvent[] = [];
    for (const row of table.rows) {
      if (row.cells.length < 4) continue;
      const date = row.cells[0].text;
      const time = row.cells[1].text;
      if (!datePattern.test(date) || !timePattern.test(time)) continue;
      parsed.push({
        date,
        time,
        location: row.cells[2].text,
        description: row.cells[3].text,
      });
    }
    if (parsed.length > 0) return parsed;
  }
  return null;
}

const DETAIL_LABELS = {
  trackingNumber: ['tracking number', 'tracking', 'tracking no', 'tracking #', 'guia', 'numero de rastreo'],
  consignee: ['consignee', 'consignee name', 'destinatario'],
  reference: ['reference', 'referencia'],
  pieces: ['pieces', 'total pieces', 'pcs', 'piezas'],
  weightLb: ['weight lb', 'weight (lb)', 'weight', 'peso'],
  dimensions: ['dimensions', 'dimensiones', 'dimension'],
  status: ['status', 'estado'],
} as const;

function matchDetailLabel(text: string): keyof typeof DETAIL_LABELS | null {
  const normalized = normalizeHeader(text);
  for (const [field, aliases] of Object.entries(DETAIL_LABELS) as Array<[keyof typeof DETAIL_LABELS, readonly string[]]>) {
    if (aliases.some((alias) => normalizeHeader(alias) === normalized)) return field;
  }
  return null;
}

function findStatusOutsideTables(html: string): string | null {
  const statusElement = html.match(
    /<(?:span|div|p)\b[^>]*(?:class|id)\s*=\s*["'][^"']*status[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div|p)>/i,
  );
  if (statusElement) {
    const text = stripTags(statusElement[1]);
    if (text) return text;
  }
  return null;
}

export function parseWarehouseDetailHtml(html: string): WarehouseDetail {
  const tables = parseTables(html);
  if (tables.length === 0) throw new CargoTrackPortalParseError('warehouse detail tables not found');

  const labels = new Map<keyof typeof DETAIL_LABELS, string>();
  let events: WarehouseEvent[] | null = null;

  for (const table of tables) {
    for (let index = 0; index < table.rows.length; index += 1) {
      const row = table.rows[index];
      if (events === null) {
        const headers = row.cells.map((cell) => cell.text);
        const dateCol = findColumn(headers, ['date', 'fecha']);
        const timeCol = findColumn(headers, ['time', 'hora']);
        const locationCol = findColumn(headers, ['location', 'ubicacion', 'lugar']);
        const descriptionCol = findColumn(headers, ['description', 'descripcion', 'event', 'evento']);
        if (dateCol >= 0 && descriptionCol >= 0) {
          const parsedEvents: WarehouseEvent[] = [];
          for (const eventRow of table.rows.slice(index + 1)) {
            if (eventRow.cells.every((cell) => !cell.text)) continue;
            parsedEvents.push({
              date: cellAt(eventRow, dateCol)?.text ?? '',
              time: cellAt(eventRow, timeCol)?.text ?? '',
              location: cellAt(eventRow, locationCol)?.text ?? '',
              description: cellAt(eventRow, descriptionCol)?.text ?? '',
            });
          }
          events = parsedEvents;
          break;
        }
      }
      if (row.cells.length >= 2) {
        const field = matchDetailLabel(row.cells[0].text);
        if (field) {
          const value = row.cells
            .slice(1)
            .map((cell) => cell.text)
            .join(' ')
            .trim();
          if (value) labels.set(field, value);
        }
      }
    }
  }

  const summary = findDetailSummary(tables);
  if (events === null) events = findHeaderlessEvents(tables);

  const trackingNumber = extractInputValue(html, 'tracking_number') ?? labels.get('trackingNumber') ?? null;
  const consignee = extractInputValue(html, 'consignee') ?? labels.get('consignee') ?? null;
  const reference = extractInputValue(html, 'reference') ?? labels.get('reference') ?? null;
  const status = labels.get('status') ?? summary?.status ?? findStatusOutsideTables(html) ?? '';

  if (events === null && !trackingNumber && !consignee && !reference) {
    throw new CargoTrackPortalParseError('warehouse detail structure not found');
  }
  if (events === null) events = [];

  const parsed = warehouseDetailSchema.safeParse({
    trackingNumber,
    consignee,
    reference,
    pieces: parseIntegerOrNull(labels.get('pieces') ?? '') ?? summary?.pieces ?? null,
    weightLb: parseNumericOrNull(labels.get('weightLb') ?? '') ?? summary?.weightLb ?? null,
    dimensions: labels.get('dimensions') ?? summary?.dimensions ?? null,
    events,
    status: status.trim(),
  });
  if (!parsed.success) throw new CargoTrackPortalParseError('invalid warehouse detail');
  return parsed.data;
}
