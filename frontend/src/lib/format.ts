export const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Administrador',
  CAJERO: 'Cajero',
  OPERADOR_BODEGA: 'Operador de bodega',
  CONTADOR: 'Contador',
  REPARTIDOR: 'Repartidor',
};

export const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  REGISTRADO: 'Registrado',
  EN_BODEGA_MIAMI: 'En bodega Miami',
  EN_TRANSITO: 'En tránsito',
  EN_PAIS_DESTINO: 'En país de destino',
  EN_BODEGA_JINOTEGA: 'En bodega Jinotega',
  EN_RUTA_ENTREGA: 'En ruta de entrega',
  ENTREGADO: 'Entregado',
  DEVUELTO: 'Devuelto',
  ANULADO: 'Anulado',
  ABANDONADO: 'Abandonado',
};

export const PAYMENT_MODE_LABELS: Record<string, string> = {
  PREPAID: 'Prepago',
  FREIGHT_COLLECT: 'Flete por cobrar',
  CREDIT: 'Crédito',
  COD: 'Contra entrega',
};

export const MODALITY_LABELS: Record<string, string> = {
  AIR: 'Aéreo',
  MAR: 'Marítimo',
  NATIONAL: 'Nacional',
};

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: 'Activo',
  LIABILITY: 'Pasivo',
  EQUITY: 'Patrimonio',
  REVENUE: 'Ingreso',
  EXPENSE: 'Gasto',
};

export const JOURNAL_STATUS_LABELS: Record<string, string> = {
  POSTED: 'Contabilizado',
  REVERSED: 'Reversado',
};

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPE_LABELS[type] ?? type;
}

export function journalStatusLabel(status: string): string {
  return JOURNAL_STATUS_LABELS[status] ?? status;
}

export function journalStatusTone(status: string): Tone {
  return status === 'REVERSED' ? 'warning' : 'success';
}

export function nicaraguaTodayDateOnly(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Managua',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function formatMoney(value: string | number | null | undefined, currency: string): string {
  const numeric = Number(value ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const prefix = currency === 'USD' ? 'US$' : 'C$';
  return `${prefix} ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatTaxPercent(value: string | number | null | undefined): string {
  const numeric = Number(value ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return `${new Intl.NumberFormat('es-NI', { maximumFractionDigits: 2 }).format(safe * 100)}%`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-NI', {
    timeZone: 'America/Managua',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-NI', {
    timeZone: 'America/Managua',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export const TENDER_METHOD_LABELS: Record<string, string> = {
  CASH_NIO: 'Efectivo NIO',
  CASH_USD: 'Efectivo USD',
  TRANSFER_NIO: 'Transferencia NIO',
  TRANSFER_USD: 'Transferencia USD',
  CARD_POS: 'Tarjeta / POS',
  CHANGE_RETURN: 'Vuelto',
  PREPAID_OR_CREDIT: 'Prepagado / crédito',
};

export const LEDGER_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Abierta',
  PARTIAL: 'Parcial',
  OVERDUE: 'Vencida',
  PAID: 'Pagada',
};

export function tenderMethodLabel(method: string): string {
  return TENDER_METHOD_LABELS[method] ?? method;
}

export function ledgerStatusLabel(status: string): string {
  return LEDGER_STATUS_LABELS[status] ?? status;
}

export function ledgerStatusTone(status: string, isOverdue = false): Tone {
  if (isOverdue || status === 'OVERDUE') return 'danger';
  if (status === 'PAID') return 'success';
  if (status === 'PARTIAL') return 'warning';
  return 'info';
}

export function shipmentStatusLabel(status: string): string {
  return SHIPMENT_STATUS_LABELS[status] ?? status;
}

export type Tone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

export function statusTone(status: string): Tone {
  if (status === 'ENTREGADO') return 'success';
  if (status === 'ANULADO' || status === 'DEVUELTO' || status === 'ABANDONADO') return 'danger';
  if (status === 'EN_TRANSITO' || status === 'EN_RUTA_ENTREGA' || status === 'EN_PAIS_DESTINO') return 'info';
  if (status === 'EN_BODEGA_MIAMI' || status === 'EN_BODEGA_JINOTEGA') return 'warning';
  return 'neutral';
}

export function canManageCustomers(role: string): boolean {
  return ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA'].includes(role);
}

export function canCancelShipments(role: string): boolean {
  return ['ADMIN', 'CAJERO'].includes(role);
}

export const ERRAND_TYPE_LABELS: Record<string, string> = {
  COMPRA_ENCARGO: 'Compra por encargo',
  MENSAJERIA_LOCAL: 'Mensajería local',
  TRAMITE_BANCARIO: 'Trámite bancario',
  DILIGENCIA_INTERNA: 'Diligencia interna',
};

export const ERRAND_STATUS_LABELS: Record<string, string> = {
  ASIGNADO: 'Asignado',
  EN_PROCESO: 'En proceso',
  COMPLETADO: 'Completado',
  ANULADO: 'Anulado',
};

export function errandTypeLabel(type: string): string {
  return ERRAND_TYPE_LABELS[type] ?? type;
}

export function errandStatusLabel(status: string): string {
  return ERRAND_STATUS_LABELS[status] ?? status;
}

export function errandStatusTone(status: string): Tone {
  if (status === 'COMPLETADO') return 'success';
  if (status === 'ANULADO') return 'danger';
  if (status === 'EN_PROCESO') return 'info';
  return 'warning';
}

export function describeError(
  error: unknown,
  messages: Record<string, string>,
  fallback: string,
): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    const code = (error as { code: string }).code;
    return messages[code] ?? fallback;
  }
  if (error instanceof TypeError) return 'No se pudo conectar con el servidor.';
  return fallback;
}
