import { useState } from 'react';
import { api, ApiError, type Shipment } from '../api';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  MODALITY_LABELS,
  shipmentStatusLabel,
} from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';

type PrintKind = 'label' | 'receipt';
type SizeMode = 'letter' | 'A4' | '80mm' | '58mm' | 'custom';

interface PrintSize {
  mode: SizeMode;
  customWidth: string;
  customHeight: string;
}

const STORAGE_KEYS: Record<PrintKind, string> = {
  label: 'pj-print-size-label',
  receipt: 'pj-print-size-receipt',
};
const DEFAULT_SIZES: Record<PrintKind, PrintSize> = {
  label: { mode: '80mm', customWidth: '80', customHeight: '120' },
  receipt: { mode: 'letter', customWidth: '216', customHeight: '279' },
};

function loadSize(kind: PrintKind): PrintSize {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[kind]);
    if (!raw) return DEFAULT_SIZES[kind];
    const parsed = JSON.parse(raw) as Partial<PrintSize>;
    return {
      mode: (['letter', 'A4', '80mm', '58mm', 'custom'].includes(String(parsed.mode)) ? parsed.mode : DEFAULT_SIZES[kind].mode) as SizeMode,
      customWidth: typeof parsed.customWidth === 'string' && parsed.customWidth ? parsed.customWidth : DEFAULT_SIZES[kind].customWidth,
      customHeight: typeof parsed.customHeight === 'string' && parsed.customHeight ? parsed.customHeight : DEFAULT_SIZES[kind].customHeight,
    };
  } catch {
    return DEFAULT_SIZES[kind];
  }
}

function cssPageSize(size: PrintSize): string {
  if (size.mode === 'letter') return 'letter';
  if (size.mode === 'A4') return 'A4';
  if (size.mode === '80mm') return '80mm 120mm';
  if (size.mode === '58mm') return '58mm 100mm';
  const width = Number(size.customWidth);
  const height = Number(size.customHeight);
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return 'letter';
  return `${width}mm ${height}mm`;
}

export function PrintShipmentModal({
  token,
  shipment,
  customerName,
  onClose,
  onUnauthorized,
}: {
  token: string;
  shipment: Shipment;
  customerName: string;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [kind, setKind] = useState<PrintKind>('label');
  const [sizes, setSizes] = useState<Record<PrintKind, PrintSize>>(() => ({
    label: loadSize('label'),
    receipt: loadSize('receipt'),
  }));
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = sizes[kind];
  const delivered = shipment.status === 'ENTREGADO';
  const balance = (Number(shipment.totalBaseNio) - Number(shipment.paidBaseNio)).toFixed(2);

  function updateSize(patch: Partial<PrintSize>) {
    const next = { ...sizes, [kind]: { ...size, ...patch } };
    setSizes(next);
    try {
      window.localStorage.setItem(STORAGE_KEYS[kind], JSON.stringify(next[kind]));
    } catch {
      // localStorage may be unavailable; size still applies for this session.
    }
  }

  async function downloadPdf() {
    setDownloading(true);
    setError(null);
    try {
      const blob = await api.downloadShipmentPdf(token, shipment.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${shipment.trackingCode}-${delivered ? 'comprobante' : 'preliquidacion'}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError('No se pudo generar el PDF. Intenta de nuevo.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <style>{`@media print { @page { size: ${cssPageSize(size)}; margin: 3mm; } }`}</style>
      <Modal
        title="Imprimir etiqueta o comprobante"
        subtitle={`${shipment.trackingCode} · ${shipmentStatusLabel(shipment.status)}`}
        onClose={onClose}
        size="md"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cerrar</button>
            <button type="button" className="btn btn-secondary" onClick={() => void downloadPdf()} disabled={downloading}>
              <Icon name="download" size={16} />
              {downloading ? 'Generando PDF…' : 'Descargar PDF Carta'}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Icon name="printer" size={16} />
              Imprimir
            </button>
          </>
        }
      >
        <div className="form-stack">
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          <div className="tab-bar" role="tablist" aria-label="Documento a imprimir">
            <button type="button" role="tab" aria-selected={kind === 'label'} className={`tab-button ${kind === 'label' ? 'active' : ''}`} onClick={() => setKind('label')}>Etiqueta</button>
            <button type="button" role="tab" aria-selected={kind === 'receipt'} className={`tab-button ${kind === 'receipt' ? 'active' : ''}`} onClick={() => setKind('receipt')}>Comprobante</button>
          </div>
          <div className="form-grid two print-controls">
            <div className="field">
              <label htmlFor="print-size">Tamaño de impresión</label>
              <select id="print-size" value={size.mode} onChange={(event) => updateSize({ mode: event.target.value as SizeMode })}>
                <option value="letter">Carta / Letter</option>
                <option value="A4">A4</option>
                <option value="80mm">80 mm (ticket)</option>
                <option value="58mm">58 mm (ticket)</option>
                <option value="custom">Personalizado (mm)</option>
              </select>
            </div>
            {size.mode === 'custom' && (
              <>
                <div className="field">
                  <label htmlFor="print-width">Ancho (mm)</label>
                  <input id="print-width" type="number" min={30} max={500} value={size.customWidth} onChange={(event) => updateSize({ customWidth: event.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="print-height">Alto (mm)</label>
                  <input id="print-height" type="number" min={30} max={1000} value={size.customHeight} onChange={(event) => updateSize({ customHeight: event.target.value })} />
                </div>
              </>
            )}
          </div>
          <p className="muted print-controls">El tamaño se guarda por documento en este dispositivo. El PDF del backend siempre sale en Carta.</p>

          {kind === 'label' ? (
            <div className={`print-area print-label size-${size.mode}`}>
              <div className="print-brand">PAQUETES JINOTEGA</div>
              <div className="print-code">{shipment.trackingCode}</div>
              <div className="print-grid">
                <span>WR</span><strong>{shipment.warehouseReceipt?.number ?? '—'}</strong>
                <span>Modalidad</span><strong>{MODALITY_LABELS[shipment.modality] ?? shipment.modality}</strong>
                <span>Peso</span><strong>{Number(shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(2)} lb</strong>
                <span>Cliente</span><strong>{customerName || 'Público general'}</strong>
                <span>Estado</span><strong>{shipmentStatusLabel(shipment.status)}</strong>
              </div>
              <div className="print-foot">Comprobante interno · {formatDate(shipment.createdAt)}</div>
            </div>
          ) : (
            <div className="print-area print-receipt">
              <div className="print-brand">PAQUETES JINOTEGA</div>
              <h3>{delivered ? 'Comprobante de pago / Factura interna' : 'Estado de cuenta / Pre-liquidación'}</h3>
              {!delivered && <p className="print-pending">PENDIENTE DE PAGO</p>}
              <div className="print-grid">
                <span>Guía</span><strong>{shipment.trackingCode}</strong>
                <span>Cliente</span><strong>{customerName || 'Público general'}</strong>
                <span>Estado</span><strong>{shipmentStatusLabel(shipment.status)}</strong>
                <span>Fecha</span><strong>{formatDateTime(shipment.createdAt)}</strong>
                <span>Modalidad</span><strong>{MODALITY_LABELS[shipment.modality] ?? shipment.modality}</strong>
                <span>Peso verificado</span><strong>{shipment.verifiedWeightLb ? `${Number(shipment.verifiedWeightLb).toFixed(2)} lb` : 'Pendiente'}</strong>
              </div>
              <h4>Detalle financiero</h4>
              <div className="print-money">
                <span>Subtotal ({shipment.currency})</span><strong>{formatMoney(shipment.subtotalOriginal, shipment.currency)}</strong>
                <span>Descuento ({shipment.discountPercent}%)</span><strong>-{formatMoney(shipment.discountAmountNio, 'NIO')}</strong>
                <span>IVA</span><strong>{formatMoney(shipment.taxOriginal, shipment.currency)}</strong>
                <span>Total ({shipment.currency})</span><strong>{formatMoney(shipment.totalOriginal, shipment.currency)}</strong>
                <span>Total en córdobas</span><strong>{formatMoney(shipment.totalBaseNio, 'NIO')}</strong>
                <span>Pagado</span><strong>{formatMoney(shipment.paidBaseNio, 'NIO')}</strong>
                <span>Saldo pendiente</span><strong>{formatMoney(balance, 'NIO')}</strong>
              </div>
              <p className="print-foot">Comprobante interno de pago. No es factura electrónica DGI.</p>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
