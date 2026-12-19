import type { OfflineDeliveryEntry } from '../lib/offline-queue';
import { formatDateTime, formatMoney, tenderMethodLabel } from '../lib/format';
import { Modal } from './Modal';

function methodLabel(entry: OfflineDeliveryEntry): string {
  if (entry.payload.outcome === 'FAILED_ATTEMPT') return 'Intento fallido';
  return tenderMethodLabel(entry.payload.collectionMethod ?? '');
}

function amountLabel(entry: OfflineDeliveryEntry): string {
  if (entry.payload.outcome === 'FAILED_ATTEMPT') return 'Sin cobro';
  if (entry.payload.collectionMethod === 'CASH_NIO') return formatMoney(entry.payload.collectedNio ?? '0', 'NIO');
  if (entry.payload.collectionMethod === 'CASH_USD') return formatMoney(entry.payload.collectedUsd ?? '0', 'USD');
  return 'Sin cobro en calle';
}

export function ProvisionalReceipt({ entry, onClose }: { entry: OfflineDeliveryEntry; onClose: () => void }) {
  return (
    <Modal
      title="Comprobante provisional"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cerrar</button>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>Imprimir provisional</button>
        </>
      }
    >
      <div className="provisional-receipt" data-testid="provisional-receipt">
        <div className="provisional-banner">PENDIENTE DE SINCRONIZAR</div>
        <p className="muted">Este comprobante no es un recibo oficial. El recibo REC-RUTA-... se emitirá al sincronizar con el servidor.</p>
        <dl className="summary-grid">
          <div><dt>Código temporal</dt><dd><strong>{entry.provisionalCode}</strong></dd></div>
          <div><dt>Guía</dt><dd>{entry.trackingCode}</dd></div>
          <div><dt>Parada</dt><dd>#{entry.sequence}</dd></div>
          <div><dt>Resultado</dt><dd>{entry.payload.outcome === 'DELIVERED' ? 'Entregado' : 'Intento fallido'}</dd></div>
          <div><dt>Método</dt><dd>{methodLabel(entry)}</dd></div>
          <div><dt>Monto</dt><dd>{amountLabel(entry)}</dd></div>
          <div><dt>Registrado</dt><dd>{formatDateTime(entry.clientRecordedAt)}</dd></div>
          <div><dt>Estado</dt><dd><span className="badge badge-warning">Pendiente de sincronizar</span></dd></div>
        </dl>
        {entry.payload.receivedByName && <p className="muted">Recibió: {entry.payload.receivedByName}</p>}
        {entry.payload.failureReason && <p className="muted">Motivo: {entry.payload.failureReason}</p>}
      </div>
    </Modal>
  );
}
