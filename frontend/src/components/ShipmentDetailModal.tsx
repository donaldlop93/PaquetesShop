import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Shipment } from '../api';
import {
  describeError,
  formatDate,
  formatDateTime,
  formatMoney,
  MODALITY_LABELS,
  PAYMENT_MODE_LABELS,
  shipmentStatusLabel,
} from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { PrintShipmentModal } from './PrintShipmentModal';
import { StatusBadge } from './StatusBadge';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  SHIPMENT_NOT_FOUND: 'La guía ya no existe.',
  SHIPMENT_ALREADY_CANCELLED: 'La guía ya fue anulada.',
  SHIPMENT_NOT_CANCELLABLE: 'La guía está en una etapa que no permite anulación directa.',
  CANCEL_PAID_REQUIRES_REFUND: 'La guía tiene pagos aplicados. Debe procesarse reembolso o nota de crédito.',
  VALIDATION_ERROR: 'El motivo de anulación debe tener entre 5 y 300 caracteres.',
  FORBIDDEN: 'Tu rol no permite anular guías.',
  ROLE_FORBIDDEN: 'Tu rol no permite anular guías.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal de esta guía.',
};

interface ShipmentDetailModalProps {
  token: string;
  shipmentId: string;
  customers: Map<string, string>;
  canCancel: boolean;
  onClose: () => void;
  onCancelled: (shipment: Shipment) => void;
  onUnauthorized: () => void;
}

export function ShipmentDetailModal({
  token,
  shipmentId,
  customers,
  canCancel,
  onClose,
  onCancelled,
  onUnauthorized,
}: ShipmentDetailModalProps) {
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [showPrint, setShowPrint] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.getShipment(token, shipmentId);
      setShipment(result.shipment);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar el detalle de la guía.'));
    } finally {
      setLoading(false);
    }
  }, [token, shipmentId, onUnauthorized]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleCancel() {
    if (!shipment) return;
    setCancelling(true);
    setError(null);
    try {
      const result = await api.cancelShipment(token, shipment.id, reason.trim());
      setShipment(result.shipment);
      setShowCancel(false);
      setReason('');
      onCancelled(result.shipment);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo anular la guía.'));
    } finally {
      setCancelling(false);
    }
  }

  const terminal = shipment
    ? ['ENTREGADO', 'DEVUELTO', 'ANULADO', 'ABANDONADO'].includes(shipment.status)
    : true;
  const balanceNio = shipment
    ? (Number(shipment.totalBaseNio) - Number(shipment.paidBaseNio)).toFixed(2)
    : '0.00';

  return (
    <>
    <Modal
      title={shipment ? `Guía ${shipment.trackingCode}` : 'Detalle de guía'}
      subtitle={shipment ? `Creada el ${formatDate(shipment.createdAt)}` : 'Cargando información…'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cerrar
          </button>
          {shipment && (
            <button type="button" className="btn btn-secondary" onClick={() => setShowPrint(true)}>
              <Icon name="printer" size={16} />
              Imprimir / PDF
            </button>
          )}
          {shipment && canCancel && !terminal && !showCancel && (
            <button type="button" className="btn btn-danger" onClick={() => setShowCancel(true)}>
              Anular guía
            </button>
          )}
        </>
      }
    >
      {loading ? (
        <div className="loading-block">Cargando detalle…</div>
      ) : !shipment ? (
        <p className="alert alert-error">
          <Icon name="alert" size={16} />
          {error ?? 'No se encontró la guía.'}
        </p>
      ) : (
        <div className="detail-stack">
          {error && (
            <p className="alert alert-error" role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}

          <div className="detail-hero">
            <div>
              <p className="eyebrow">Estado actual</p>
              <div className="detail-title-row">
                <h3>{shipmentStatusLabel(shipment.status)}</h3>
                <StatusBadge status={shipment.status} />
              </div>
              <p className="muted">
                {MODALITY_LABELS[shipment.modality] ?? shipment.modality} ·{' '}
                {shipment.description}
              </p>
            </div>
            <div className="detail-total">
              <span>Total a cobrar</span>
              <strong className="tabular">{formatMoney(shipment.totalBaseNio, 'NIO')}</strong>
              <small>
                Pagado {formatMoney(shipment.paidBaseNio, 'NIO')} · Saldo{' '}
                {formatMoney(balanceNio, 'NIO')}
              </small>
            </div>
          </div>

          <div className="detail-grid">
            <div>
              <span className="detail-label">Cliente</span>
              <strong>
                {shipment.customerId
                  ? customers.get(shipment.customerId) ?? 'Cliente registrado'
                  : 'Público general'}
              </strong>
            </div>
            <div>
              <span className="detail-label">Peso declarado</span>
              <strong>{Number(shipment.declaredWeightLb).toFixed(4)} lb</strong>
            </div>
            <div>
              <span className="detail-label">Peso verificado</span>
              <strong>
                {shipment.verifiedWeightLb
                  ? `${Number(shipment.verifiedWeightLb).toFixed(4)} lb`
                  : 'Pendiente en bodega'}
              </strong>
            </div>
            <div>
              <span className="detail-label">Modo de pago</span>
              <strong>{PAYMENT_MODE_LABELS[shipment.paymentMode] ?? shipment.paymentMode}</strong>
            </div>
            <div>
              <span className="detail-label">Tarifa congelada</span>
              <strong>
                {shipment.tariffRateSnapshot
                  ? `${formatMoney(shipment.tariffRateSnapshot, shipment.currency)}/lb`
                  : '—'}
              </strong>
            </div>
            <div>
              <span className="detail-label">Tasa de cambio</span>
              <strong>{shipment.exchangeRateUsed}</strong>
            </div>
            <div>
              <span className="detail-label">Warehouse Receipt</span>
              <strong>{shipment.warehouseReceipt ? shipment.warehouseReceipt.number : '—'}</strong>
            </div>
            <div>
              <span className="detail-label">Tracking proveedor</span>
              <strong className="mono">{shipment.carrierTracking ?? '—'}</strong>
            </div>
          </div>

          <div className="detail-finance">
            <div className="quote-line">
              <span>Subtotal original ({shipment.currency})</span>
              <strong className="tabular">{formatMoney(shipment.subtotalOriginal, shipment.currency)}</strong>
            </div>
            <div className="quote-line">
              <span>Descuento ({shipment.discountPercent}%)</span>
              <strong className="tabular">
                -{formatMoney(
                  shipment.currency === 'USD' ? shipment.discountAmountUsd : shipment.discountAmountNio,
                  shipment.currency,
                )}
              </strong>
            </div>
            <div className="quote-line">
              <span>IVA</span>
              <strong className="tabular">{formatMoney(shipment.taxOriginal, shipment.currency)}</strong>
            </div>
            <div className="quote-line">
              <span>Total original</span>
              <strong className="tabular">{formatMoney(shipment.totalOriginal, shipment.currency)}</strong>
            </div>
            <div className="quote-line total-nio">
              <span>Total en córdobas</span>
              <strong className="tabular">{formatMoney(shipment.totalBaseNio, 'NIO')}</strong>
            </div>
          </div>

          {showCancel && (
            <section className="cancel-box">
              <h3>Anular guía</h3>
              <p className="muted">
                La guía no se elimina: queda con estado ANULADO y auditoría del motivo. Si tiene pagos
                aplicados, el backend bloqueará la anulación directa.
              </p>
              <div className="field">
                <label htmlFor="cancel-reason">Motivo de anulación *</label>
                <textarea
                  id="cancel-reason"
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Describe el motivo (mínimo 5 caracteres)"
                  maxLength={300}
                />
              </div>
              <div className="inline-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setShowCancel(false);
                    setReason('');
                  }}
                  disabled={cancelling}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void handleCancel()}
                  disabled={cancelling || reason.trim().length < 5}
                >
                  {cancelling ? 'Anulando…' : 'Confirmar anulación'}
                </button>
              </div>
            </section>
          )}

          <section>
            <h3 className="section-title">Historial de eventos</h3>
            {shipment.events.length === 0 ? (
              <p className="muted">Sin eventos registrados.</p>
            ) : (
              <ol className="timeline">
                {[...shipment.events].reverse().map((event) => (
                  <li key={event.id}>
                    <span className="timeline-dot" />
                    <div>
                      <strong>{shipmentStatusLabel(event.toStatus)}</strong>
                      <span className="cell-sub">
                        {event.location} · {formatDateTime(event.createdAt)}
                      </span>
                      {event.notes && <p>{event.notes}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </Modal>
    {showPrint && shipment && (
      <PrintShipmentModal
        token={token}
        shipment={shipment}
        customerName={shipment.customerId ? customers.get(shipment.customerId) ?? 'Cliente registrado' : 'Público general'}
        onClose={() => setShowPrint(false)}
        onUnauthorized={onUnauthorized}
      />
    )}
    </>
  );
}
