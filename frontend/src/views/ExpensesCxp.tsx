import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type CashSession,
  type CreatePayablePaymentInput,
  type Payable,
  type Supplier,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import {
  describeError,
  formatDate,
  formatMoney,
  nicaraguaTodayDateOnly,
} from '../lib/format';

export interface PaymentOption {
  code: string;
  label: string;
  currency: 'NIO' | 'USD' | null;
  cash: boolean;
}

export const PAYMENT_OPTIONS: PaymentOption[] = [
  { code: '1101.01', label: 'Caja NIO', currency: 'NIO', cash: true },
  { code: '1101.02', label: 'Caja USD', currency: 'USD', cash: true },
  { code: '1102.01', label: 'Banco NIO', currency: 'NIO', cash: false },
  { code: '1102.02', label: 'Banco USD', currency: 'USD', cash: false },
  { code: '2101.01', label: 'Cuenta por pagar (CxP)', currency: null, cash: false },
];

export const CXP_ERROR_MESSAGES: Record<string, string> = {
  PAYABLE_DETAILS_REQUIRED: 'Indica proveedor, factura y cuotas para el gasto a crédito.',
  PAYABLE_NOT_APPLICABLE: 'Los datos de proveedor solo aplican al pago a crédito (CxP).',
  SUPPLIER_NOT_FOUND: 'El proveedor ya no existe.',
  SUPPLIER_CODE_EXISTS: 'Ya existe un proveedor con ese código.',
  PAYABLE_DUPLICATE_INVOICE: 'Ya existe una cuenta por pagar con ese número de factura.',
  INSTALLMENT_SUM_MISMATCH: 'La suma de las cuotas debe coincidir exactamente con el monto del gasto.',
  INVALID_INSTALLMENT_DUE_DATE: 'Las fechas de vencimiento deben ser válidas y no anteriores a la fecha del gasto.',
  PAYABLE_NOT_FOUND: 'La cuenta por pagar ya no existe.',
  PAYABLE_BRANCH_REQUIRED: 'La cuenta por pagar no tiene sucursal asignada.',
  PAYABLE_WITHOUT_INSTALLMENTS: 'Esta cuenta por pagar no tiene cuotas registradas.',
  PAYMENT_EXCEEDS_BALANCE: 'El monto del pago supera el saldo pendiente.',
  INVALID_PAYMENT_AMOUNT: 'El monto del pago debe ser mayor que cero.',
  PAYMENT_CURRENCY_MISMATCH: 'La moneda no coincide con la cuenta de caja o banco.',
  FORBIDDEN_ACCOUNT: 'Tu rol no permite pagar con esa cuenta.',
  IDEMPOTENCY_CONFLICT: 'La solicitud se repitió con datos distintos. Recarga e intenta de nuevo.',
  CASH_SESSION_REQUIRED: 'Abre una sesión de caja en esta sucursal para pagos en efectivo.',
  CASH_SESSION_NOT_APPLICABLE: 'La sesión de caja solo aplica a pagos en efectivo.',
  CASH_SESSION_CLOSED: 'La sesión de caja ya está cerrada.',
  CASH_SESSION_FORBIDDEN: 'La sesión de caja pertenece a otro usuario.',
  CASH_SESSION_NOT_FOUND: 'La sesión de caja no existe.',
  CASH_SESSION_BRANCH_MISMATCH: 'La sesión de caja pertenece a otra sucursal.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  BRANCH_INACTIVE: 'La sucursal no está activa.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  INVALID_PAYMENT_DATE: 'La fecha del pago no es válida.',
  INVALID_PAYMENT_ACCOUNT: 'La cuenta de pago no es válida.',
};

const PAYABLE_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Pendiente',
  PARTIAL: 'Parcial',
  PAID: 'Pagada',
};

const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

function toCents(value: string): number {
  return Math.round(Number(value) * 100);
}

function centsToString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

function payablePaidOriginalCents(payable: Payable): number {
  return payable.installments.reduce((sum, installment) => sum + toCents(installment.paidOriginal), 0);
}

function payablePaidOriginal(payable: Payable): string {
  return centsToString(payablePaidOriginalCents(payable));
}

function payableBalanceOriginal(payable: Payable): string {
  return centsToString(toCents(payable.totalOriginal) - payablePaidOriginalCents(payable));
}

export function PayablesPanel({
  token,
  role,
  branchId,
  onUnauthorized,
  onError,
  onNotice,
}: {
  token: string;
  role: string;
  branchId: string;
  onUnauthorized: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [payables, setPayables] = useState<Payable[]>([]);
  const [loading, setLoading] = useState(true);
  const [paymentFor, setPaymentFor] = useState<Payable | null>(null);
  const paymentKeys = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listPayables(token, { branchId, status: 'OPEN', limit: 100 });
      setPayables(result.payables);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onError(describeError(err, CXP_ERROR_MESSAGES, 'No se pudo cargar las cuentas por pagar.'));
    } finally {
      setLoading(false);
    }
  }, [token, branchId, onUnauthorized, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPayment = (payable: Payable) => {
    if (!paymentKeys.current.has(payable.id)) {
      paymentKeys.current.set(payable.id, crypto.randomUUID());
    }
    setPaymentFor(payable);
  };

  return (
    <section className="panel">
      <div className="toolbar">
        <div>
          <h2>Cuentas por pagar</h2>
          <p className="muted">Facturas a proveedores con cuotas de vencimiento y pagos parciales o totales.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <Icon name="refresh" size={17} />
          Actualizar
        </button>
      </div>
      {loading ? (
        <div className="loading-block">Cargando cuentas por pagar…</div>
      ) : payables.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><Icon name="receipt" size={28} /></span>
          <h3>Sin cuentas por pagar</h3>
          <p>Registra un gasto con pago a crédito (CxP) para crear una cuenta por pagar.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Proveedor</th>
                <th>Factura</th>
                <th>Moneda</th>
                <th>Total</th>
                <th>Pagado</th>
                <th>Saldo</th>
                <th>Próximo vencimiento</th>
                <th>Cuotas</th>
                <th>Estado</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {payables.map((payable) => {
                const installmentSummary = payable.installments
                  .map((installment) => `${installment.installmentNumber}: ${formatDate(installment.dueDate)} · ${formatMoney(installment.amountOriginal, payable.currency)}`)
                  .join(' · ');
                return (
                  <tr key={payable.id}>
                    <td><strong>{payable.supplierName ?? '—'}</strong></td>
                    <td>{payable.invoiceNumber}</td>
                    <td>{payable.currency}</td>
                    <td className="tabular">{formatMoney(payable.totalOriginal, payable.currency)}</td>
                    <td className="tabular">{formatMoney(payablePaidOriginal(payable), payable.currency)}</td>
                    <td className="tabular"><strong>{formatMoney(payableBalanceOriginal(payable), payable.currency)}</strong></td>
                    <td>{formatDate(payable.nextDueDate)}</td>
                    <td>
                      <span>{payable.installments.length} cuotas</span>
                      {installmentSummary && <span className="cell-sub">{installmentSummary}</span>}
                    </td>
                    <td>
                      <span className={`badge ${payable.status === 'PAID' ? 'badge-success' : payable.status === 'PARTIAL' ? 'badge-info' : 'badge-warning'}`}>
                        {PAYABLE_STATUS_LABELS[payable.status] ?? payable.status}
                      </span>
                    </td>
                    <td className="cell-actions">
                      {(payable.status === 'OPEN' || payable.status === 'PARTIAL') && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPayment(payable)}>
                          Pago
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {paymentFor && (
        <PayablePaymentModal
          token={token}
          role={role}
          branchId={branchId}
          payable={paymentFor}
          idempotencyKey={paymentKeys.current.get(paymentFor.id)!}
          onClose={() => setPaymentFor(null)}
          onPaid={(message) => {
            paymentKeys.current.delete(paymentFor.id);
            setPaymentFor(null);
            onNotice(message);
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </section>
  );
}

export function PayablePaymentModal({
  token,
  role,
  branchId,
  payable,
  idempotencyKey,
  onClose,
  onPaid,
  onUnauthorized,
}: {
  token: string;
  role: string;
  branchId: string;
  payable: Payable;
  idempotencyKey: string;
  onClose: () => void;
  onPaid: (message: string) => void;
  onUnauthorized: () => void;
}) {
  const balanceOriginal = payableBalanceOriginal(payable);
  const paymentOptions = PAYMENT_OPTIONS.filter(
    (option) =>
      option.code !== '2101.01' &&
      option.currency === payable.currency &&
      (role === 'CAJERO' ? option.cash : true),
  );
  const defaultAccountCode = (paymentOptions.find((option) => !option.cash) ?? paymentOptions[0])?.code ?? '';
  const [paymentAcctCode, setPaymentAcctCode] = useState(defaultAccountCode);
  const [paymentDate, setPaymentDate] = useState(nicaraguaTodayDateOnly());
  const [amountOriginal, setAmountOriginal] = useState(balanceOriginal);
  const [reference, setReference] = useState('');
  const [cashSession, setCashSession] = useState<CashSession | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = paymentOptions.find((option) => option.code === paymentAcctCode) ?? paymentOptions[0];
  const isCash = selected?.cash ?? false;

  useEffect(() => {
    let cancelled = false;
    api
      .getCurrentCashSession(token, branchId)
      .then((result) => {
        if (!cancelled) setCashSession(result.session);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onUnauthorized();
      });
    return () => {
      cancelled = true;
    };
  }, [token, branchId, onUnauthorized]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!moneyPattern.test(amountOriginal.trim()) || Number(amountOriginal) <= 0) {
      setError('Ingresa un monto válido mayor que cero con hasta 2 decimales.');
      return;
    }
    if (toCents(amountOriginal.trim()) > toCents(balanceOriginal)) {
      setError(CXP_ERROR_MESSAGES.PAYMENT_EXCEEDS_BALANCE);
      return;
    }
    if (!selected) {
      setError('No hay una cuenta de pago disponible para esta moneda.');
      return;
    }
    if (isCash && !cashSession) {
      setError(CXP_ERROR_MESSAGES.CASH_SESSION_REQUIRED);
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.createPayablePayment(token, payable.id, {
        idempotencyKey,
        paymentDate,
        paymentAcctCode: selected.code as CreatePayablePaymentInput['paymentAcctCode'],
        cashSessionId: isCash && cashSession ? cashSession.id : null,
        amountOriginal: amountOriginal.trim(),
        reference: reference.trim() || null,
      });
      const payment = result.payment;
      let message = 'Pago registrado y contabilizado correctamente.';
      if (Number(payment.fxGainBaseNio) > 0) {
        message += ` Ganancia cambiaria ${formatMoney(payment.fxGainBaseNio, 'NIO')}.`;
      }
      if (Number(payment.fxLossBaseNio) > 0) {
        message += ` Pérdida cambiaria ${formatMoney(payment.fxLossBaseNio, 'NIO')}.`;
      }
      onPaid(message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, CXP_ERROR_MESSAGES, 'No se pudo registrar el pago.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Registrar pago CxP"
      subtitle={`${payable.supplierName ?? 'Proveedor'} · factura ${payable.invoiceNumber}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="payable-payment-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Registrando…' : 'Registrar pago'}
          </button>
        </>
      }
    >
      <form id="payable-payment-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <p className="muted">
          Saldo pendiente: <strong>{formatMoney(balanceOriginal, payable.currency)}</strong>
        </p>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="payable-payment-date">Fecha de pago</label>
            <input id="payable-payment-date" type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="payable-payment-amount">Monto ({payable.currency})</label>
            <input id="payable-payment-amount" inputMode="decimal" placeholder="0.00" value={amountOriginal} onChange={(event) => setAmountOriginal(event.target.value)} required />
            <span className="field-hint">Puedes pagar una parte; el saldo queda para pagos futuros.</span>
          </div>
          <div className="field">
            <label htmlFor="payable-payment-account">Cuenta de pago</label>
            <select id="payable-payment-account" value={selected?.code ?? ''} onChange={(event) => setPaymentAcctCode(event.target.value)}>
              {paymentOptions.map((option) => (
                <option key={option.code} value={option.code}>{option.label}</option>
              ))}
            </select>
            {isCash && (
              <span className="field-hint">
                {cashSession
                  ? 'Se descontará de tu sesión de caja abierta.'
                  : 'No tienes una sesión de caja abierta en esta sucursal.'}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor="payable-payment-reference">Referencia (opcional)</label>
            <input id="payable-payment-reference" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={80} placeholder="N.º de cheque, transferencia…" />
          </div>
        </div>
        <p className="muted">El diferencial cambiario lo calcula el sistema; no se muestra aquí.</p>
      </form>
    </Modal>
  );
}

export function SuppliersPanel({
  token,
  role,
  onUnauthorized,
  onError,
  onNotice,
}: {
  token: string;
  role: string;
  onUnauthorized: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<{ supplier: Supplier | null } | null>(null);
  const canManage = role === 'ADMIN' || role === 'CONTADOR';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listSuppliers(token);
      setSuppliers(result.suppliers);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onError(describeError(err, CXP_ERROR_MESSAGES, 'No se pudo cargar la lista de proveedores.'));
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="panel">
      <div className="toolbar">
        <div>
          <h2>Proveedores</h2>
          <p className="muted">Proveedores para facturas a crédito (cuentas por pagar).</p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={() => setModal({ supplier: null })}>
            <Icon name="plus" size={18} />
            Nuevo proveedor
          </button>
        )}
      </div>
      {loading ? (
        <div className="loading-block">Cargando proveedores…</div>
      ) : suppliers.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><Icon name="users" size={28} /></span>
          <h3>Sin proveedores</h3>
          <p>Registra el primer proveedor para facturas a crédito.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Código</th>
                <th>Nombre</th>
                <th>RUC/EIN</th>
                <th>Moneda</th>
                <th>Teléfono</th>
                {canManage && <th aria-label="Acciones" />}
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr key={supplier.id}>
                  <td><strong>{supplier.code}</strong></td>
                  <td>{supplier.name}</td>
                  <td>{supplier.rucOrEin ?? '—'}</td>
                  <td>{supplier.currency}</td>
                  <td>{supplier.phone ?? '—'}</td>
                  {canManage && (
                    <td className="cell-actions">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ supplier })}>
                        Editar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <SupplierFormModal
          token={token}
          supplier={modal.supplier}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onNotice('Proveedor guardado correctamente.');
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </section>
  );
}

export function SupplierFormModal({
  token,
  supplier,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  supplier: Supplier | null;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const isEdit = supplier !== null;
  const [code, setCode] = useState(supplier?.code ?? '');
  const [name, setName] = useState(supplier?.name ?? '');
  const [rucOrEin, setRucOrEin] = useState(supplier?.rucOrEin ?? '');
  const [currency, setCurrency] = useState<'NIO' | 'USD'>(supplier?.currency ?? 'USD');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!isEdit && code.trim().length < 2) {
      setError('El código debe tener al menos 2 caracteres.');
      return;
    }
    if (!name.trim()) {
      setError('El nombre del proveedor es obligatorio.');
      return;
    }
    setSubmitting(true);
    try {
      if (isEdit) {
        await api.updateSupplier(token, supplier.id, {
          name: name.trim(),
          rucOrEin: rucOrEin.trim() || null,
          currency,
          phone: phone.trim() || null,
        });
      } else {
        await api.createSupplier(token, {
          code: code.trim(),
          name: name.trim(),
          rucOrEin: rucOrEin.trim() || null,
          currency,
          phone: phone.trim() || null,
        });
      }
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, CXP_ERROR_MESSAGES, 'No se pudo guardar el proveedor.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Editar proveedor' : 'Nuevo proveedor'}
      subtitle={isEdit ? supplier.code : 'Proveedor para facturas a crédito (cuentas por pagar).'}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="supplier-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : 'Guardar proveedor'}
          </button>
        </>
      }
    >
      <form id="supplier-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="supplier-code">Código</label>
            <input id="supplier-code" value={code} onChange={(event) => setCode(event.target.value)} disabled={isEdit} maxLength={20} placeholder="Ej. PROV-01" required={!isEdit} />
            {isEdit && <span className="field-hint">El código no se puede modificar.</span>}
          </div>
          <div className="field">
            <label htmlFor="supplier-name">Nombre</label>
            <input id="supplier-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="Razón social o nombre" required />
          </div>
          <div className="field">
            <label htmlFor="supplier-ruc">RUC/EIN (opcional)</label>
            <input id="supplier-ruc" value={rucOrEin} onChange={(event) => setRucOrEin(event.target.value)} maxLength={30} placeholder="Número de identificación fiscal" />
          </div>
          <div className="field">
            <label htmlFor="supplier-currency">Moneda</label>
            <select id="supplier-currency" value={currency} onChange={(event) => setCurrency(event.target.value as 'NIO' | 'USD')}>
              <option value="NIO">NIO</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="supplier-phone">Teléfono (opcional)</label>
            <input id="supplier-phone" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={30} placeholder="Teléfono de contacto" />
          </div>
        </div>
      </form>
    </Modal>
  );
}
