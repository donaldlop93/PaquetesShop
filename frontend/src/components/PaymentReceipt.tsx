import type { ReactNode } from 'react';
import type { Payment } from '../api';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  ledgerStatusLabel,
  ledgerStatusTone,
  tenderMethodLabel,
} from '../lib/format';
import { Icon } from './Icon';

interface PaymentReceiptProps {
  payment: Payment;
  customerName?: string;
  shipmentLabels?: Record<string, string>;
  footer?: ReactNode;
}

export function PaymentReceipt({ payment, customerName, shipmentLabels, footer }: PaymentReceiptProps) {
  const customerLabel = payment.customer?.fullName ?? customerName ?? 'Cliente';
  const hasCredit = Number(payment.creditAmountNio) > 0;
  return (
    <div className="receipt-card">
      <div className="receipt-header">
        <div>
          <p className="eyebrow">Comprobante de pago interno</p>
          <h2 className="mono">{payment.receiptNumber}</h2>
          <p className="muted">Registrado el {formatDateTime(payment.createdAt)}</p>
        </div>
        <span className="empty-icon accent">
          <Icon name="receipt" size={26} />
        </span>
      </div>

      <div className="receipt-total-row">
        <div>
          <span className="detail-label">Total aplicado</span>
          <strong className="receipt-total">{formatMoney(payment.totalAppliedNio, 'NIO')}</strong>
        </div>
        <div>
          <span className="detail-label">Entregado neto</span>
          <strong>{formatMoney(payment.totalTenderedNio, 'NIO')}</strong>
        </div>
      </div>

      <dl className="receipt-summary">
        <div>
          <dt>Cliente</dt>
          <dd>{customerLabel}</dd>
        </div>
        <div>
          <dt>Tasa aplicada</dt>
          <dd className="tabular">{Number(payment.exchangeRate).toFixed(4)} NIO/USD</dd>
        </div>
        <div>
          <dt>Saldo a crédito CxC</dt>
          <dd className="tabular">{formatMoney(payment.creditAmountNio, 'NIO')}</dd>
        </div>
        {hasCredit && (
          <div>
            <dt>Vencimiento del crédito</dt>
            <dd>{payment.dueDate ? formatDate(payment.dueDate) : '—'}</dd>
          </div>
        )}
      </dl>

      {payment.tenders.length > 0 && (
        <section className="receipt-section">
          <h3>Formas de pago</h3>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Método</th>
                  <th>Monto original</th>
                  <th>Tasa</th>
                  <th>Equivalente NIO</th>
                  <th>Referencia</th>
                </tr>
              </thead>
              <tbody>
                {payment.tenders.map((tender) => (
                  <tr key={tender.id}>
                    <td>{tenderMethodLabel(tender.method)}</td>
                    <td className="tabular">{formatMoney(tender.amountOrig, tender.currency)}</td>
                    <td className="tabular">{Number(tender.exchangeRate).toFixed(4)}</td>
                    <td className="tabular">{formatMoney(tender.amountBaseNio, 'NIO')}</td>
                    <td className="mono">{tender.referenceCode ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="receipt-section">
        <h3>Aplicación a guías</h3>
        <div className="table-wrap">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>Guía</th>
                <th>Monto aplicado</th>
              </tr>
            </thead>
            <tbody>
              {payment.allocations.map((allocation) => (
                <tr key={allocation.id}>
                  <td className="mono">
                    {allocation.shipmentTrackingCode ?? shipmentLabels?.[allocation.shipmentId] ?? allocation.shipmentId}
                  </td>
                  <td className="tabular">{formatMoney(allocation.allocatedBaseNio, 'NIO')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {payment.ledgerEntries.length > 0 && (
        <section className="receipt-section">
          <h3>Movimientos de cuenta por cobrar</h3>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Vencimiento</th>
                  <th>Monto</th>
                  <th>Pagado</th>
                  <th>Saldo</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {payment.ledgerEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.entryType}</td>
                    <td>{entry.dueDate ? formatDate(entry.dueDate) : '—'}</td>
                    <td className="tabular">{formatMoney(entry.amountBaseNio, 'NIO')}</td>
                    <td className="tabular">{formatMoney(entry.paidBaseNio, 'NIO')}</td>
                    <td className="tabular">{formatMoney(entry.balanceNio, 'NIO')}</td>
                    <td>
                      <span className={`badge badge-${ledgerStatusTone(entry.status)}`}>
                        {ledgerStatusLabel(entry.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {footer && <div className="receipt-footer">{footer}</div>}
    </div>
  );
}
