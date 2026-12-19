import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type CashOverage,
  type CashSession,
  type EmployeeReceivable,
  type Expense,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import {
  describeError,
  formatDate,
  formatDateTime,
  formatMoney,
  nicaraguaTodayDateOnly,
} from '../lib/format';

type Tab = 'expenses' | 'overages' | 'receivables';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  BRANCH_INACTIVE: 'La sucursal no está activa.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  INVALID_EXPENSE_DATE: 'La fecha del gasto no es válida.',
  INVALID_EXPENSE_ACCOUNT: 'Selecciona una cuenta de gasto válida.',
  INVALID_PAYMENT_ACCOUNT: 'La cuenta de pago no es válida.',
  PAYMENT_CURRENCY_MISMATCH: 'La moneda no coincide con la cuenta de caja o banco.',
  INVALID_EXPENSE_AMOUNT: 'El monto del gasto debe ser mayor que cero.',
  INVALID_RECEIPT_IMAGE: 'El comprobante no es válido.',
  INVALID_IMAGE: 'El comprobante debe ser una imagen JPEG o WebP.',
  PAYLOAD_TOO_LARGE: 'El comprobante supera el límite de 2 MB.',
  UNSUPPORTED_MEDIA_TYPE: 'Formato de comprobante no soportado. Usa JPEG o WebP.',
  CASH_SESSION_REQUIRED: 'Abre una sesión de caja en esta sucursal para gastos en efectivo.',
  CASH_SESSION_NOT_APPLICABLE: 'La sesión de caja solo aplica a pagos en efectivo.',
  CASH_SESSION_CLOSED: 'La sesión de caja ya está cerrada.',
  CASH_SESSION_FORBIDDEN: 'La sesión de caja pertenece a otro usuario.',
  CASH_SESSION_NOT_FOUND: 'La sesión de caja no existe.',
  CASH_SESSION_BRANCH_MISMATCH: 'La sesión de caja pertenece a otra sucursal.',
  CASH_OVERAGE_ALREADY_RESOLVED: 'El sobrante ya fue resuelto.',
  CASH_OVERAGE_NOT_FOUND: 'El sobrante ya no existe.',
  OVERAGE_HOLD_PERIOD_ACTIVE: 'Aún no se cumple el plazo de retención configurado para reconocerlo como ingreso.',
  OVERAGE_ORIGINAL_RATE_NOT_FOUND: 'No se encontró la tasa histórica original del sobrante en USD.',
  INVALID_TARGET_ACCOUNT: 'La cuenta destino no es válida.',
  RECEIVABLE_ALREADY_SETTLED: 'La cuenta por cobrar ya fue liquidada.',
  RECEIVABLE_NOT_FOUND: 'La cuenta por cobrar ya no existe.',
  EXCHANGE_RATE_NOT_FOUND: 'No hay tasa de cambio registrada para la fecha del gasto.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const EXPENSE_CATEGORIES = [
  { label: 'Combustible y mantenimiento', account: '5201.05' },
  { label: 'Gastos operativos generales', account: '5201.01' },
  { label: 'Comisiones motomandados', account: '5201.06' },
] as const;

const PAYMENT_OPTIONS = [
  { code: '1101.01', label: 'Caja NIO', currency: 'NIO' as const, cash: true },
  { code: '1101.02', label: 'Caja USD', currency: 'USD' as const, cash: true },
  { code: '1102.01', label: 'Banco NIO', currency: 'NIO' as const, cash: false },
  { code: '1102.02', label: 'Banco USD', currency: 'USD' as const, cash: false },
  { code: '2101.01', label: 'Cuenta por pagar (CxP)', currency: null, cash: false },
];

const OVERAGE_STATUS_LABELS: Record<string, string> = {
  PENDING_REVIEW: 'Pendiente de revisión',
  RECLASSIFIED: 'Reclasificado',
  RECOGNIZED_AS_INCOME: 'Reconocido como ingreso',
};

const RECEIVABLE_SOURCE_LABELS: Record<string, string> = {
  CASH_SHORTAGE: 'Faltante de caja',
  ROUTE_SHORTAGE: 'Faltante de ruta',
  ERRAND_ADVANCE: 'Anticipo de mandado',
  OTHER: 'Otro',
};

const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

export function ExpensesView({
  token,
  role,
  branchId,
  branchName,
  onUnauthorized,
}: {
  token: string;
  role: string;
  branchId: string;
  branchName: string;
  onUnauthorized: () => void;
}) {
  const [tab, setTab] = useState<Tab>('expenses');
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [overages, setOverages] = useState<CashOverage[]>([]);
  const [receivables, setReceivables] = useState<EmployeeReceivable[]>([]);
  const [session, setSession] = useState<CashSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expenseModal, setExpenseModal] = useState(false);
  const [overageModal, setOverageModal] = useState<CashOverage | null>(null);
  const [receivableModal, setReceivableModal] = useState<EmployeeReceivable | null>(null);

  async function openReceipt(url: string) {
    setError(null);
    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setError('No se pudo abrir el comprobante.');
        return;
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      window.open(objectUrl, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch {
      setError('No se pudo conectar con el servidor.');
    }
  }

  const canHandle = role === 'ADMIN' || role === 'CONTADOR';
  const canUseCash = role === 'ADMIN' || role === 'CAJERO';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'expenses') {
        const result = await api.listExpenses(token, { branchId, limit: 100 });
        setExpenses(result.expenses);
      } else if (tab === 'overages') {
        const result = await api.listCashOverages(token, { branchId });
        setOverages(result.overages);
      } else {
        const result = await api.listEmployeeReceivables(token, { branchId });
        setReceivables(result.receivables);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar la información.'));
    } finally {
      setLoading(false);
    }
  }, [token, tab, branchId, onUnauthorized]);

  useEffect(() => {
    setNotice(null);
    void load();
  }, [load]);

  useEffect(() => {
    setSession(null);
    if (!canUseCash) return;
    let cancelled = false;
    api
      .getCurrentCashSession(token, branchId)
      .then((result) => {
        if (!cancelled) setSession(result.session);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onUnauthorized();
      });
    return () => {
      cancelled = true;
    };
  }, [token, branchId, canUseCash, onUnauthorized]);

  function notify(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 5000);
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Gastos y cierre de caja</p>
          <h1>Gastos de {branchName}</h1>
          <p className="muted">
            Gastos operativos con asiento contable, comprobantes privados, sobrantes de arqueo y cuentas por cobrar
            de empleados.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <Icon name="refresh" size={17} />
          Actualizar
        </button>
      </header>

      {notice && (
        <p className="alert alert-success" role="status">
          <Icon name="check" size={16} />
          {notice}
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}

      <div className="tab-bar" role="tablist" aria-label="Secciones de gastos y cierre">
        <button type="button" role="tab" aria-selected={tab === 'expenses'} className={`tab-button ${tab === 'expenses' ? 'active' : ''}`} onClick={() => setTab('expenses')}>
          Gastos
        </button>
        {canHandle && (
          <button type="button" role="tab" aria-selected={tab === 'overages'} className={`tab-button ${tab === 'overages' ? 'active' : ''}`} onClick={() => setTab('overages')}>
            Sobrantes
          </button>
        )}
        {canHandle && (
          <button type="button" role="tab" aria-selected={tab === 'receivables'} className={`tab-button ${tab === 'receivables' ? 'active' : ''}`} onClick={() => setTab('receivables')}>
            CxC empleados
          </button>
        )}
      </div>

      {tab === 'expenses' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Gastos registrados</h2>
              <p className="muted">
                {canUseCash && session
                  ? `Sesión de caja abierta: ${formatDateTime(session.openedAt)}`
                  : canUseCash
                    ? 'Sin sesión de caja abierta para tu usuario en esta sucursal.'
                    : 'Puedes registrar gastos con banco o cuenta por pagar.'}
              </p>
            </div>
            {(role === 'ADMIN' || role === 'CAJERO' || role === 'CONTADOR') && (
              <button type="button" className="btn btn-primary" onClick={() => setExpenseModal(true)}>
                <Icon name="plus" size={18} />
                Registrar gasto
              </button>
            )}
          </div>
          {loading ? (
            <div className="loading-block">Cargando gastos…</div>
          ) : expenses.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="receipt" size={28} /></span>
              <h3>Sin gastos registrados</h3>
              <p>Registra el primer gasto operativo de la sucursal.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Categoría</th>
                    <th>Descripción</th>
                    <th>Pago</th>
                    <th>Monto</th>
                    <th>Comprobante</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((expense) => (
                    <tr key={expense.id}>
                      <td>{formatDate(expense.expenseDate)}</td>
                      <td>
                        <strong>{expense.category}</strong>
                        <span className="cell-sub">{expense.expenseAcctCode}</span>
                      </td>
                      <td>{expense.description}</td>
                      <td>
                        {PAYMENT_OPTIONS.find((option) => option.code === expense.paymentAcctCode)?.label ?? expense.paymentAcctCode}
                        <span className="cell-sub">{expense.cashSessionId ? 'Sesión de caja' : 'Sin sesión'}</span>
                      </td>
                      <td>
                        <strong className="tabular">{formatMoney(expense.amountOriginal, expense.currency)}</strong>
                        {expense.currency === 'USD' && (
                          <span className="cell-sub">{formatMoney(expense.amountBaseNio, 'NIO')} · tasa {expense.exchangeRate}</span>
                        )}
                      </td>
                      <td>
                        {expense.receiptImageUrl ? (
                          <button type="button" className="btn btn-link btn-sm" onClick={() => void openReceipt(expense.receiptImageUrl as string)}>
                            Ver comprobante
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'overages' && canHandle && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Sobrantes de arqueo</h2>
              <p className="muted">Pasivo 2104.03 pendiente de investigación. No se reconoce como ingreso automáticamente.</p>
            </div>
          </div>
          {loading ? (
            <div className="loading-block">Cargando sobrantes…</div>
          ) : overages.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="cash" size={28} /></span>
              <h3>Sin sobrantes registrados</h3>
              <p>Los sobrantes de cierres de caja aparecerán aquí.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cierre</th>
                    <th>Moneda</th>
                    <th>Monto</th>
                    <th>Estado</th>
                    <th>Resolución</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {overages.map((overage) => (
                    <tr key={overage.id}>
                      <td>{formatDateTime(overage.cashSessionClosedAt ?? overage.createdAt)}</td>
                      <td>{overage.currency}</td>
                      <td className="tabular">
                        {overage.currency === 'NIO'
                          ? formatMoney(overage.amountNio, 'NIO')
                          : formatMoney(overage.amountUsd, 'USD')}
                      </td>
                      <td>
                        <span className={`badge ${overage.status === 'PENDING_REVIEW' ? 'badge-warning' : 'badge-success'}`}>
                          {OVERAGE_STATUS_LABELS[overage.status] ?? overage.status}
                        </span>
                      </td>
                      <td>
                        {overage.resolutionReason ? (
                          <>
                            {overage.resolutionReason}
                            <span className="cell-sub">{overage.resolvedByName ?? ''} {overage.resolvedAt ? `· ${formatDateTime(overage.resolvedAt)}` : ''}</span>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="cell-actions">
                        {overage.status === 'PENDING_REVIEW' && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOverageModal(overage)}>
                            Resolver
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'receivables' && canHandle && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Cuentas por cobrar de empleados</h2>
              <p className="muted">Faltantes de caja, rutas y anticipos de mandados pendientes de reposición o transferencia.</p>
            </div>
          </div>
          {loading ? (
            <div className="loading-block">Cargando cuentas por cobrar…</div>
          ) : receivables.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="users" size={28} /></span>
              <h3>Sin cuentas por cobrar</h3>
              <p>Los faltantes y anticipos de empleados aparecerán aquí.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Empleado</th>
                    <th>Origen</th>
                    <th>Monto</th>
                    <th>Estado</th>
                    <th>Registro</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {receivables.map((receivable) => (
                    <tr key={receivable.id}>
                      <td><strong>{receivable.employeeName}</strong></td>
                      <td>
                        {RECEIVABLE_SOURCE_LABELS[receivable.sourceType] ?? receivable.sourceType}
                        {receivable.generalErrandCode ? ` · ${receivable.generalErrandCode}` : ''}
                      </td>
                      <td className="tabular">{formatMoney(receivable.amountNio, 'NIO')}</td>
                      <td>
                        <span className={`badge ${receivable.status === 'SETTLED' ? 'badge-success' : 'badge-warning'}`}>
                          {receivable.status === 'SETTLED' ? 'Liquidada' : 'Pendiente'}
                        </span>
                      </td>
                      <td>{formatDate(receivable.createdAt)}</td>
                      <td className="cell-actions">
                        {receivable.status === 'OPEN' && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReceivableModal(receivable)}>
                            Liquidar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {expenseModal && (
        <ExpenseFormModal
          token={token}
          role={role}
          branchId={branchId}
          session={session}
          onClose={() => setExpenseModal(false)}
          onSaved={() => { setExpenseModal(false); notify('Gasto registrado y contabilizado correctamente.'); void load(); }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {overageModal && (
        <OverageResolveModal
          token={token}
          role={role}
          overage={overageModal}
          onClose={() => setOverageModal(null)}
          onResolved={(message) => { setOverageModal(null); notify(message); void load(); }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {receivableModal && (
        <ReceivableSettleModal
          token={token}
          canUseCash={canUseCash}
          session={session}
          receivable={receivableModal}
          onClose={() => setReceivableModal(null)}
          onSettled={() => { setReceivableModal(null); notify('Cuenta por cobrar liquidada correctamente.'); void load(); }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

function ExpenseFormModal({
  token,
  role,
  branchId,
  session,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  role: string;
  branchId: string;
  session: CashSession | null;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const canUseCash = role === 'ADMIN' || role === 'CAJERO';
  const availablePayments = PAYMENT_OPTIONS.filter((option) => canUseCash || !option.cash);
  const [categoryIndex, setCategoryIndex] = useState(0);
  const [paymentIndex, setPaymentIndex] = useState(0);
  const [cxpCurrency, setCxpCurrency] = useState<'NIO' | 'USD'>('NIO');
  const [expenseDate, setExpenseDate] = useState(nicaraguaTodayDateOnly());
  const [description, setDescription] = useState('');
  const [amountOriginal, setAmountOriginal] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const payment = availablePayments[paymentIndex];
  const currency = payment.currency ?? cxpCurrency;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const category = EXPENSE_CATEGORIES[categoryIndex];
    if (!moneyPattern.test(amountOriginal.trim()) || Number(amountOriginal) <= 0) {
      setError('Ingresa un monto válido mayor que cero con hasta 2 decimales.');
      return;
    }
    if (description.trim().length < 3) {
      setError('La descripción debe tener al menos 3 caracteres.');
      return;
    }
    if (payment.cash && !session) {
      setError(ERROR_MESSAGES.CASH_SESSION_REQUIRED);
      return;
    }
    if (file) {
      if (!['image/jpeg', 'image/webp'].includes(file.type)) {
        setError('El comprobante debe ser una imagen JPEG o WebP.');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        setError('El comprobante supera el límite de 2 MB.');
        return;
      }
    }
    setSubmitting(true);
    try {
      let receiptImageUrl: string | null = null;
      if (file) {
        const uploaded = await api.uploadReceipt(token, file, file.type, branchId);
        receiptImageUrl = uploaded.upload.url;
      }
      await api.createExpense(token, {
        branchId,
        cashSessionId: payment.cash && session ? session.id : null,
        expenseDate,
        category: category.label,
        expenseAcctCode: category.account,
        paymentAcctCode: payment.code,
        description: description.trim(),
        currency,
        amountOriginal: amountOriginal.trim(),
        receiptImageUrl,
      });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo registrar el gasto.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Registrar gasto"
      subtitle="El gasto genera un asiento contable y se descuenta de la caja si pagas en efectivo."
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="expense-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Registrando…' : 'Registrar gasto'}
          </button>
        </>
      }
    >
      <form id="expense-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="expense-category">Categoría</label>
            <select id="expense-category" value={categoryIndex} onChange={(event) => setCategoryIndex(Number(event.target.value))}>
              {EXPENSE_CATEGORIES.map((category, index) => (
                <option key={category.account} value={index}>{category.label} ({category.account})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="expense-date">Fecha del gasto</label>
            <input id="expense-date" type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="expense-payment">Forma de pago</label>
            <select id="expense-payment" value={paymentIndex} onChange={(event) => setPaymentIndex(Number(event.target.value))}>
              {availablePayments.map((option, index) => (
                <option key={option.code} value={index}>{option.label}</option>
              ))}
            </select>
            {payment.cash && (
              <span className="field-hint">
                {session ? 'Se descontará de tu sesión de caja abierta.' : 'No tienes una sesión de caja abierta en esta sucursal.'}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor="expense-amount">Monto ({currency})</label>
            <input id="expense-amount" inputMode="decimal" placeholder="0.00" value={amountOriginal} onChange={(event) => setAmountOriginal(event.target.value)} required />
          </div>
          {!payment.currency && (
            <div className="field">
              <label htmlFor="expense-currency">Moneda de la cuenta por pagar</label>
              <select id="expense-currency" value={cxpCurrency} onChange={(event) => setCxpCurrency(event.target.value as 'NIO' | 'USD')}>
                <option value="NIO">NIO</option>
                <option value="USD">USD</option>
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="expense-receipt">Comprobante (opcional)</label>
            <input id="expense-receipt" type="file" accept="image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <span className="field-hint">JPEG o WebP, máximo 2 MB. Se guarda de forma privada.</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="expense-description">Descripción</label>
          <textarea id="expense-description" rows={3} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Detalle del gasto, proveedor o referencia" required />
        </div>
        {role === 'CAJERO' && (
          <p className="muted">Los gastos en efectivo requieren tu sesión de caja abierta.</p>
        )}
      </form>
    </Modal>
  );
}

function OverageResolveModal({
  token,
  role,
  overage,
  onClose,
  onResolved,
  onUnauthorized,
}: {
  token: string;
  role: string;
  overage: CashOverage;
  onClose: () => void;
  onResolved: (message: string) => void;
  onUnauthorized: () => void;
}) {
  const [resolution, setResolution] = useState<'RECLASSIFIED' | 'RECOGNIZED_AS_INCOME'>('RECLASSIFIED');
  const [targetAccountCode, setTargetAccountCode] = useState('1103.01');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = overage.currency === 'NIO' ? formatMoney(overage.amountNio, 'NIO') : formatMoney(overage.amountUsd, 'USD');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (reason.trim().length < 5) {
      setError('El motivo debe tener al menos 5 caracteres.');
      return;
    }
    if (resolution === 'RECLASSIFIED' && !targetAccountCode.trim()) {
      setError('Indica la cuenta contable destino.');
      return;
    }
    setSubmitting(true);
    try {
      await api.resolveCashOverage(token, overage.id, {
        resolution,
        ...(resolution === 'RECLASSIFIED' ? { targetAccountCode: targetAccountCode.trim() } : {}),
        reason: reason.trim(),
      });
      onResolved(
        resolution === 'RECOGNIZED_AS_INCOME'
          ? 'Sobrante reconocido como ingreso y contabilizado.'
          : 'Sobrante reclasificado y contabilizado.',
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo resolver el sobrante.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Resolver sobrante de caja"
      subtitle={`${amount} · ${formatDateTime(overage.cashSessionClosedAt ?? overage.createdAt)}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="overage-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Resolviendo…' : 'Confirmar resolución'}
          </button>
        </>
      }
    >
      <form id="overage-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="overage-resolution">Tipo de resolución</label>
          <select id="overage-resolution" value={resolution} onChange={(event) => setResolution(event.target.value as typeof resolution)}>
            <option value="RECLASSIFIED">Reclasificar a otra cuenta</option>
            {role === 'ADMIN' && <option value="RECOGNIZED_AS_INCOME">Reconocer como ingreso (tras plazo de retención)</option>}
          </select>
        </div>
        {resolution === 'RECLASSIFIED' && (
          <div className="field">
            <label htmlFor="overage-target">Cuenta contable destino</label>
            <input id="overage-target" value={targetAccountCode} onChange={(event) => setTargetAccountCode(event.target.value)} placeholder="Ej. 1103.01" required />
            <span className="field-hint">Cuentas permitidas: CxC clientes 1103.01 o CxC empleados 1103.02.</span>
          </div>
        )}
        <div className="field">
          <label htmlFor="overage-reason">Motivo</label>
          <textarea id="overage-reason" rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explica la investigación y el destino del sobrante" required />
        </div>
      </form>
    </Modal>
  );
}

function ReceivableSettleModal({
  token,
  canUseCash,
  session,
  receivable,
  onClose,
  onSettled,
  onUnauthorized,
}: {
  token: string;
  canUseCash: boolean;
  session: CashSession | null;
  receivable: EmployeeReceivable;
  onClose: () => void;
  onSettled: () => void;
  onUnauthorized: () => void;
}) {
  const [method, setMethod] = useState<'BANK_TRANSFER' | 'CASH_REPLENISHMENT'>('BANK_TRANSFER');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (method === 'CASH_REPLENISHMENT' && !session) {
      setError(ERROR_MESSAGES.CASH_SESSION_REQUIRED);
      return;
    }
    setSubmitting(true);
    try {
      await api.settleEmployeeReceivable(token, receivable.id, {
        method,
        ...(method === 'CASH_REPLENISHMENT' && session ? { cashSessionId: session.id } : {}),
      });
      onSettled();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo liquidar la cuenta por cobrar.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Liquidar cuenta por cobrar"
      subtitle={`${receivable.employeeName} · ${formatMoney(receivable.amountNio, 'NIO')}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="receivable-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Liquidando…' : 'Confirmar liquidación'}
          </button>
        </>
      }
    >
      <form id="receivable-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="receivable-method">Método de liquidación</label>
          <select id="receivable-method" value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
            <option value="BANK_TRANSFER">Transferencia bancaria (Banco NIO 1102.01)</option>
            {canUseCash && <option value="CASH_REPLENISHMENT">Reposición en caja (Caja NIO 1101.01)</option>}
          </select>
          {method === 'CASH_REPLENISHMENT' && (
            <span className="field-hint">
              {session
                ? `Se sumará a tu sesión de caja abierta (${formatDateTime(session.openedAt)}).`
                : 'No tienes una sesión de caja abierta en esta sucursal.'}
            </span>
          )}
        </div>
        <p className="muted">
          Se debita la cuenta de caja o banco y se acredita CxC empleados (1103.02) por {formatMoney(receivable.amountNio, 'NIO')}.
        </p>
      </form>
    </Modal>
  );
}
