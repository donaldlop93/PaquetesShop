import { useState, type FormEvent } from 'react';
import { api, ApiError, type Shipment } from '../api';
import { describeError } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  MIXED_CUSTOMER_BATCH: 'El lote solo puede incluir guías de un mismo cliente.',
  SHIPMENT_NOT_READY: 'Todas las guías deben estar en bodega Jinotega.',
  BATCH_BRANCH_MISMATCH: 'Las guías deben pertenecer a la misma sucursal.',
  SHIPMENT_NOT_FOUND: 'Una de las guías ya no existe.',
  DUPLICATE_SHIPMENT_IN_BATCH: 'Hay una guía repetida en el lote.',
  FORBIDDEN: 'Tu rol no permite entregar lotes en mostrador.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal del lote.',
};

export function BatchDeliverModal({
  token,
  branchId,
  customerId,
  customerName,
  shipments,
  onClose,
  onDone,
  onUnauthorized,
}: {
  token: string;
  branchId: string;
  customerId: string;
  customerName: string;
  shipments: Shipment[];
  onClose: () => void;
  onDone: (receiptNumber: string, publicToken: string) => void;
  onUnauthorized: () => void;
}) {
  const [receivedByName, setReceivedByName] = useState('');
  const [receivedByDocument, setReceivedByDocument] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = shipments.reduce((sum, item) => sum + Number(item.totalBaseNio), 0);
  const paid = shipments.reduce((sum, item) => sum + Number(item.paidBaseNio), 0);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (receivedByName.trim().length < 2) {
      setError('Escribe el nombre completo de quien recibe.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.batchDeliver(token, {
        idempotencyKey,
        customerId,
        branchId,
        shipmentIds: shipments.map((item) => item.id),
        receivedByName: receivedByName.trim(),
        receivedByDocument: receivedByDocument.trim() || null,
        deliveryNotes: deliveryNotes.trim() || null,
      });
      onDone(result.receipt.receiptNumber, result.receipt.publicToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo entregar el lote.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Entrega en mostrador · lote único"
      subtitle={`${customerName} · ${shipments.length} guía(s)`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="batch-deliver-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Entregando…' : 'Confirmar entrega'}
          </button>
        </>
      }
    >
      <form id="batch-deliver-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="panel">
          <p className="muted">Guías incluidas: <strong>{shipments.map((item) => item.trackingCode).join(', ')}</strong></p>
          <p className="muted">Total facturado: <strong>{total.toFixed(2)}</strong> · Pagado: <strong>{paid.toFixed(2)}</strong> · Saldo: <strong>{(total - paid).toFixed(2)}</strong></p>
          <p className="muted">Se emitirá un solo comprobante consolidado <strong>REC-LOTE-...</strong> para todas las guías.</p>
        </div>
        <div className="field">
          <label htmlFor="batch-receiver">Nombre de quien recibe *</label>
          <input id="batch-receiver" value={receivedByName} onChange={(event) => setReceivedByName(event.target.value)} maxLength={120} required />
        </div>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="batch-document">Cédula / documento</label>
            <input id="batch-document" value={receivedByDocument} onChange={(event) => setReceivedByDocument(event.target.value)} maxLength={30} />
          </div>
          <div className="field">
            <label htmlFor="batch-notes">Notas de entrega</label>
            <input id="batch-notes" value={deliveryNotes} onChange={(event) => setDeliveryNotes(event.target.value)} maxLength={300} />
          </div>
        </div>
      </form>
    </Modal>
  );
}
