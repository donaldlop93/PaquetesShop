import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  api,
  ApiError,
  type CashSession,
  type CreatePaymentInput,
  type Customer,
  type CustomerLedger,
  type Payment,
  type PaymentListItem,
  type Pagination,
  type Shipment,
  type TenderMethod,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { PaymentReceipt } from '../components/PaymentReceipt';
import { codPendingBalance, codPendingOnly } from '../lib/cod';
import {
  describeError,
  formatDate,
  formatMoney,
  ledgerStatusLabel,
  ledgerStatusTone,
  tenderMethodLabel,
} from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  VALIDATION_ERROR: 'Revisa los datos del cobro.',
  CUSTOMER_NOT_FOUND: 'El cliente seleccionado ya no existe.',
  SHIPMENT_NOT_FOUND: 'Una de las guías seleccionadas ya no existe.',
  SHIPMENT_BRANCH_MISMATCH: 'Una guía pertenece a otra sucursal.',
  MIXED_CUSTOMER_BATCH: 'Todas las guías del cobro deben ser del mismo cliente.',
  ALLOCATION_EXCEEDS_BALANCE: 'El monto aplicado a una guía supera su saldo pendiente.',
  CASH_SESSION_REQUIRED: 'Para cobrar en efectivo o dar vuelto necesitas una caja abierta en esta sucursal.',
  CASH_SESSION_NOT_FOUND: 'La sesión de caja ya no existe. Actualiza la vista de Caja.',
  CASH_SESSION_CLOSED: 'La sesión de caja ya está cerrada.',
  CREDIT_NOT_ENABLED: 'El cliente no tiene crédito habilitado.',
  CREDIT_LIMIT_EXCEEDED: 'El saldo a crédito supera el cupo disponible del cliente.',
  OVERDUE_CREDIT_BLOCKED: 'El cliente tiene saldo vencido. Un administrador puede autorizar una excepción con motivo.',
  CREDIT_EXCEPTION_FORBIDDEN: 'Solo un administrador puede autorizar excepciones de crédito vencido.',
  CREDIT_ON_EXISTING_BALANCE: 'No se puede aplicar crédito nuevo sobre guías con saldo a crédito existente.',
  COD_CREDIT_NOT_ALLOWED: 'No se puede aplicar crédito sobre una guía COD. El cobro COD exige pago completo.',
  COD_FULL_PAYMENT_REQUIRED: 'El cobro de una guía COD exige el pago completo de flete y COD.',
  INVALID_TENDER: 'Una forma de pago no es válida. Revisa método, moneda, monto, referencia y vuelto.',
  INSUFFICIENT_TENDER: 'El monto recibido no cubre el total a aplicar.',
  UNDERPAYMENT_FX: 'El monto recibido no cubre el total en NIO de las guías en dólares.',
  OVERPAYMENT: 'El monto recibido supera el total a aplicar sin crédito.',
  EXCHANGE_RATE_NOT_FOUND: 'No hay una tasa de cambio registrada para procesar el pago.',
  PAYMENT_NOT_FOUND: 'El pago ya no existe.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const MONEY_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

const TENDER_METHODS: TenderMethod[] = [
  'CASH_NIO',
  'CASH_USD',
  'TRANSFER_NIO',
  'TRANSFER_USD',
  'CARD_POS',
  'CHANGE_RETURN',
];

function isPositiveMoney(value: string): boolean {
  return MONEY_PATTERN.test(value) && Number(value) > 0;
}

function methodFixedCurrency(method: TenderMethod): 'NIO' | 'USD' | null {
  if (method === 'CASH_NIO' || method === 'TRANSFER_NIO') return 'NIO';
  if (method === 'CASH_USD' || method === 'TRANSFER_USD') return 'USD';
  return null;
}

function methodRequiresCash(method: TenderMethod): boolean {
  return method === 'CASH_NIO' || method === 'CASH_USD' || method === 'CHANGE_RETURN';
}

function methodNeedsReference(method: TenderMethod): boolean {
  return method === 'TRANSFER_NIO' || method === 'TRANSFER_USD' || method === 'CARD_POS';
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function pendingBalance(shipment: Shipment): string {
  return codPendingBalance(shipment).toFixed(2);
}

function handleAuthError(err: unknown, onUnauthorized: () => void): boolean {
  if (err instanceof ApiError && err.status === 401) {
    onUnauthorized();
    return true;
  }
  return false;
}

interface CustomerPickerProps {
  token: string;
  selected: Customer | null;
  onSelect: (customer: Customer | null) => void;
  onUnauthorized: () => void;
}

function CustomerPicker({ token, selected, onSelect, onUnauthorized }: CustomerPickerProps) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const term = search.trim();
    if (!term) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }
    const current = ++requestId.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .listCustomers(token, term)
        .then((response) => {
          if (current !== requestId.current) return;
          setResults(response.customers);
          setError(null);
        })
        .catch((err: unknown) => {
          if (current !== requestId.current) return;
          if (handleAuthError(err, onUnauthorized)) return;
          setError(describeError(err, ERROR_MESSAGES, 'No se pudo buscar clientes.'));
        })
        .finally(() => {
          if (current === requestId.current) setLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search, token, onUnauthorized]);

  if (selected) {
    return (
      <div className="customer-selected-card">
        <div>
          <strong>{selected.fullName}</strong>
          <span className="cell-sub">
            {selected.code} · {selected.phone}
          </span>
          <span className="cell-sub">
            {selected.creditEnabled
              ? `Crédito habilitado · cupo ${formatMoney(selected.creditLimitNio, 'NIO')}`
              : 'Crédito no habilitado'}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setSearch('');
            setResults([]);
            setError(null);
            onSelect(null);
          }}
        >
          Cambiar cliente
        </button>
      </div>
    );
  }

  return (
    <div className="customer-picker">
      <div className="search-form">
        <span className="search-icon">
          <Icon name="search" size={17} />
        </span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nombre, código, teléfono o RUC…"
          aria-label="Buscar cliente"
        />
      </div>
      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}
      {!search.trim() ? (
        <p className="field-hint">Escribe al menos parte del nombre, teléfono o código para buscar.</p>
      ) : loading ? (
        <p className="field-hint">Buscando clientes…</p>
      ) : results.length === 0 ? (
        <p className="field-hint">No se encontraron clientes con ese criterio.</p>
      ) : (
        <ul className="customer-results">
          {results.map((customer) => (
            <li key={customer.id}>
              <button type="button" className="customer-result" onClick={() => onSelect(customer)}>
                <span>
                  <strong>{customer.fullName}</strong>
                  <small>
                    {customer.code} · {customer.phone}
                  </small>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface TenderDraft {
  id: string;
  method: TenderMethod;
  currency: 'NIO' | 'USD';
  amountOrig: string;
  referenceCode: string;
}

function emptyTender(): TenderDraft {
  return {
    id: newIdempotencyKey(),
    method: 'CASH_NIO',
    currency: 'NIO',
    amountOrig: '',
    referenceCode: '',
  };
}

interface NewPaymentTabProps {
  token: string;
  role: string;
  branchId: string;
  initialCustomer: Customer | null;
  onUnauthorized: () => void;
  onNavigateCash: () => void;
  onGoHistory: () => void;
}

function NewPaymentTab({
  token,
  role,
  branchId,
  initialCustomer,
  onUnauthorized,
  onNavigateCash,
  onGoHistory,
}: NewPaymentTabProps) {
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer);
  const [pending, setPending] = useState<Shipment[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [tenders, setTenders] = useState<TenderDraft[]>(() => [emptyTender()]);
  const [useCredit, setUseCredit] = useState(false);
  const [creditExceptionReason, setCreditExceptionReason] = useState('');
  const [session, setSession] = useState<CashSession | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Payment | null>(null);
  const [receiptCustomerName, setReceiptCustomerName] = useState<string | undefined>(undefined);
  const [receiptShipmentLabels, setReceiptShipmentLabels] = useState<Record<string, string>>({});
  const pendingRequestId = useRef(0);
  const sessionRequestId = useRef(0);
  const lastPayloadSignature = useRef<string | null>(null);
  const idempotencyKey = useRef<string>(newIdempotencyKey());

  useEffect(() => {
    if (initialCustomer) setCustomer(initialCustomer);
  }, [initialCustomer]);

  const loadSession = useCallback(async () => {
    const requestId = ++sessionRequestId.current;
    setLoadingSession(true);
    setSessionError(null);
    setSession(null);
    try {
      const response = await api.getCurrentCashSession(token, branchId);
      if (requestId !== sessionRequestId.current) return;
      setSession(response.session);
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      if (requestId !== sessionRequestId.current) return;
      setSession(null);
      setSessionError(describeError(err, ERROR_MESSAGES, 'No se pudo consultar la caja abierta.'));
    } finally {
      if (requestId === sessionRequestId.current) setLoadingSession(false);
    }
  }, [token, branchId, onUnauthorized]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    setAllocations({});
    setUseCredit(false);
    setCreditExceptionReason('');
    setError(null);
    if (!customer) {
      pendingRequestId.current += 1;
      setPending([]);
      setPendingError(null);
      setLoadingPending(false);
      return;
    }
    const current = ++pendingRequestId.current;
    setLoadingPending(true);
    setPendingError(null);
    api
      .listPendingShipments(token, branchId, customer.id)
      .then((response) => {
        if (current !== pendingRequestId.current) return;
        setPending(response.shipments);
      })
      .catch((err: unknown) => {
        if (current !== pendingRequestId.current) return;
        if (handleAuthError(err, onUnauthorized)) return;
        setPending([]);
        setPendingError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar las guías del cliente.'));
      })
      .finally(() => {
        if (current === pendingRequestId.current) setLoadingPending(false);
      });
  }, [customer, token, branchId, onUnauthorized]);

  const selectedShipments = pending.filter((shipment) => allocations[shipment.id] !== undefined);
  const totalAllocations = selectedShipments.reduce((sum, shipment) => {
    const amount = Number(allocations[shipment.id] ?? '0');
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
  const receivedNio = tenders.reduce((sum, tender) => {
    if (tender.currency !== 'NIO') return sum;
    const amount = Number(tender.amountOrig || '0');
    if (!Number.isFinite(amount)) return sum;
    return sum + (tender.method === 'CHANGE_RETURN' ? -amount : amount);
  }, 0);
  const receivedUsd = tenders.reduce((sum, tender) => {
    if (tender.currency !== 'USD') return sum;
    const amount = Number(tender.amountOrig || '0');
    if (!Number.isFinite(amount)) return sum;
    return sum + (tender.method === 'CHANGE_RETURN' ? -amount : amount);
  }, 0);
  const cashRequiredButClosed = tenders.some((tender) => methodRequiresCash(tender.method)) && !session;

  function toggleShipment(shipment: Shipment, checked: boolean) {
    setAllocations((current) => {
      if (!checked) {
        const next = { ...current };
        delete next[shipment.id];
        return next;
      }
      return { ...current, [shipment.id]: pendingBalance(shipment) };
    });
  }

  function updateAllocation(shipmentId: string, value: string) {
    setAllocations((current) => ({ ...current, [shipmentId]: value }));
  }

  function updateTender(id: string, update: Partial<TenderDraft>) {
    setTenders((current) => current.map((tender) => (tender.id === id ? { ...tender, ...update } : tender)));
  }

  function changeTenderMethod(id: string, method: TenderMethod) {
    const fixed = methodFixedCurrency(method);
    setTenders((current) =>
      current.map((tender) =>
        tender.id === id
          ? {
              ...tender,
              method,
              currency: fixed ?? tender.currency,
              referenceCode: methodNeedsReference(method) ? tender.referenceCode : '',
            }
          : tender,
      ),
    );
  }

  function resetForNewPayment() {
    pendingRequestId.current += 1;
    setCustomer(null);
    setReceipt(null);
    setReceiptCustomerName(undefined);
    setReceiptShipmentLabels({});
    setAllocations({});
    setTenders([emptyTender()]);
    setUseCredit(false);
    setCreditExceptionReason('');
    setPending([]);
    setError(null);
    lastPayloadSignature.current = null;
    idempotencyKey.current = newIdempotencyKey();
    void loadSession();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!customer) {
      setError('Selecciona el cliente que realiza el pago.');
      return;
    }
    if (selectedShipments.length === 0) {
      setError('Selecciona al menos una guía con saldo pendiente.');
      return;
    }
    const builtAllocations: CreatePaymentInput['allocations'] = [];
    for (const shipment of selectedShipments) {
      const amount = (allocations[shipment.id] ?? '').trim();
      if (!isPositiveMoney(amount)) {
        setError(`El monto aplicado a ${shipment.trackingCode} debe ser mayor que cero y tener hasta 2 decimales.`);
        return;
      }
      if (Number(amount) > Number(pendingBalance(shipment)) + 0.005) {
        setError(`El monto aplicado a ${shipment.trackingCode} supera su saldo pendiente.`);
        return;
      }
      builtAllocations.push({ shipmentId: shipment.id, amountBaseNio: Number(amount).toFixed(2) });
    }
    if (tenders.length === 0 && !useCredit) {
      setError('Agrega al menos una forma de pago o marca el saldo a crédito.');
      return;
    }
    for (const tender of tenders) {
      const amount = tender.amountOrig.trim();
      if (!isPositiveMoney(amount)) {
        setError(`El monto de ${tenderMethodLabel(tender.method)} debe ser positivo con hasta 2 decimales.`);
        return;
      }
      if (methodNeedsReference(tender.method) && tender.referenceCode.trim().length < 3) {
        setError(`${tenderMethodLabel(tender.method)} requiere un código de referencia de al menos 3 caracteres.`);
        return;
      }
    }
    if (cashRequiredButClosed) {
      setError(ERROR_MESSAGES.CASH_SESSION_REQUIRED);
      return;
    }
    if (useCredit && !customer.creditEnabled) {
      setError(ERROR_MESSAGES.CREDIT_NOT_ENABLED);
      return;
    }

    const builtTenders: CreatePaymentInput['tenders'] = tenders.map((tender) => ({
      method: tender.method,
      currency: tender.currency,
      amountOrig: Number(tender.amountOrig.trim()).toFixed(2),
      referenceCode: tender.referenceCode.trim() ? tender.referenceCode.trim() : null,
    }));
    const reason = creditExceptionReason.trim();
    const cashTendersPresent = tenders.some((tender) => methodRequiresCash(tender.method));
    const payloadBase: Omit<CreatePaymentInput, 'idempotencyKey'> = {
      branchId,
      ...(cashTendersPresent && session ? { cashSessionId: session.id } : {}),
      customerId: customer.id,
      allocations: builtAllocations,
      tenders: builtTenders,
      ...(useCredit
        ? { useCredit: true, ...(reason ? { creditExceptionReason: reason } : {}) }
        : {}),
    };
    const signature = JSON.stringify(payloadBase);
    if (signature !== lastPayloadSignature.current) {
      lastPayloadSignature.current = signature;
      idempotencyKey.current = newIdempotencyKey();
    }
    setBusy(true);
    try {
      const result = await api.createPayment(token, { ...payloadBase, idempotencyKey: idempotencyKey.current });
      setReceipt(result.payment);
      setReceiptCustomerName(customer.fullName);
      setReceiptShipmentLabels(Object.fromEntries(pending.map((shipment) => [shipment.id, shipment.trackingCode])));
      lastPayloadSignature.current = null;
      idempotencyKey.current = newIdempotencyKey();
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo registrar el pago.'));
    } finally {
      setBusy(false);
    }
  }

  if (receipt) {
    return (
      <section className="panel">
        <PaymentReceipt
          payment={receipt}
          customerName={receiptCustomerName}
          shipmentLabels={receiptShipmentLabels}
          footer={
            <>
              <button type="button" className="btn btn-primary" onClick={resetForNewPayment}>
                <Icon name="plus" size={18} />
                Nuevo cobro
              </button>
              <button type="button" className="btn btn-secondary" onClick={onGoHistory}>
                <Icon name="receipt" size={18} />
                Ver historial
              </button>
            </>
          }
        />
      </section>
    );
  }

  return (
    <form className="payment-layout" onSubmit={(event) => void handleSubmit(event)}>
      <div className="payment-main">
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Cliente</h2>
              <p className="muted">Selecciona a quién se imputará el pago.</p>
            </div>
          </header>
          <CustomerPicker token={token} selected={customer} onSelect={setCustomer} onUnauthorized={onUnauthorized} />
        </section>

        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Guías con saldo pendiente</h2>
              <p className="muted">
                {customer
                  ? `${customer.code} · ${customer.fullName} · sucursal activa`
                  : 'Selecciona un cliente para ver sus guías por cobrar.'}
              </p>
            </div>
          </header>
          {pendingError && (
            <p className="alert alert-error" role="alert">
              <Icon name="alert" size={16} />
              {pendingError}
            </p>
          )}
          {!customer ? (
            <div className="empty-state compact">
              <span className="empty-icon">
                <Icon name="package" size={24} />
              </span>
              <h3>Sin cliente seleccionado</h3>
              <p>El pago se aplica a una o varias guías del mismo cliente.</p>
            </div>
          ) : loadingPending ? (
            <div className="loading-block">Cargando guías del cliente…</div>
          ) : pending.length === 0 ? (
            <div className="empty-state compact">
              <span className="empty-icon">
                <Icon name="check" size={24} />
              </span>
              <h3>No hay guías con saldo pendiente</h3>
              <p>Este cliente no tiene saldos por cobrar en la sucursal activa.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table payment-shipments-table">
                <thead>
                  <tr>
                    <th aria-label="Seleccionar" />
                    <th>Guía</th>
                    <th>Total</th>
                    <th>Pagado</th>
                    <th>Saldo</th>
                    <th>Monto a aplicar (NIO)</th>
                  </tr>
                </thead>
                <tbody>
                  {pending.map((shipment) => {
                    const selected = allocations[shipment.id] !== undefined;
                    return (
                      <tr key={shipment.id} className={selected ? 'row-selected' : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={(event) => toggleShipment(shipment, event.target.checked)}
                            aria-label={`Seleccionar guía ${shipment.trackingCode}`}
                          />
                        </td>
                        <td>
                          <strong className="mono">{shipment.trackingCode}</strong>
                          <span className="cell-sub">{shipment.description}</span>
                        </td>
                        <td className="tabular">{formatMoney(shipment.totalBaseNio, 'NIO')}</td>
                        <td className="tabular">{formatMoney(shipment.paidBaseNio, 'NIO')}</td>
                        <td className="tabular">
                          <strong>{formatMoney(pendingBalance(shipment), 'NIO')}</strong>
                          {shipment.paymentMode === 'COD' && (
                            <span className="cell-sub">
                              COD pendiente: {formatMoney(codPendingOnly(shipment), 'NIO')}
                            </span>
                          )}
                        </td>
                        <td>
                          {selected ? (
                            <input
                              className="table-input mono-input"
                              inputMode="decimal"
                              value={allocations[shipment.id] ?? ''}
                              onChange={(event) => updateAllocation(shipment.id, event.target.value)}
                              aria-label={`Monto a aplicar a ${shipment.trackingCode}`}
                            />
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Formas de pago</h2>
              <p className="muted">Efectivo, transferencia, tarjeta o vuelto. Puedes combinar varias.</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setTenders((current) => [...current, emptyTender()])}
            >
              <Icon name="plus" size={16} />
              Agregar
            </button>
          </header>

          {loadingSession ? (
            <p className="field-hint">Consultando caja abierta…</p>
          ) : session ? (
            <p className="alert alert-success">
              <Icon name="check" size={16} />
              Caja abierta para tu usuario en esta sucursal. Los cobros en efectivo se suman a tu arqueo.
            </p>
          ) : (
            <div className="alert alert-warning tender-session-warning">
              <Icon name="alert" size={16} />
              <span>
                {sessionError ?? 'No tienes una caja abierta en esta sucursal.'} Puedes cobrar por transferencia o
                tarjeta; para efectivo o vuelto primero abre caja.
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onNavigateCash}>
                Ir a Caja
              </button>
            </div>
          )}

          {tenders.length === 0 ? (
            <div className="empty-state compact">
              <span className="empty-icon">
                <Icon name="cash" size={24} />
              </span>
              <h3>Sin formas de pago</h3>
              <p>Agrega un método o marca el saldo total a crédito si el cliente lo tiene habilitado.</p>
            </div>
          ) : (
            <div className="tender-list">
              {tenders.map((tender, index) => {
                const fixedCurrency = methodFixedCurrency(tender.method);
                return (
                  <div className="tender-row" key={tender.id}>
                    <div className="field">
                      <label>Método {index + 1}</label>
                      <select
                        value={tender.method}
                        onChange={(event) => changeTenderMethod(tender.id, event.target.value as TenderMethod)}
                      >
                        {TENDER_METHODS.map((method) => (
                          <option key={method} value={method}>
                            {method === 'CHANGE_RETURN' ? 'Vuelto (cambio entregado)' : tenderMethodLabel(method)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Moneda</label>
                      {fixedCurrency ? (
                        <span className="tender-fixed-currency">{fixedCurrency}</span>
                      ) : (
                        <select
                          value={tender.currency}
                          onChange={(event) =>
                            updateTender(tender.id, { currency: event.target.value as 'NIO' | 'USD' })
                          }
                        >
                          <option value="NIO">NIO</option>
                          <option value="USD">USD</option>
                        </select>
                      )}
                    </div>
                    <div className="field">
                      <label>Monto ({tender.currency})</label>
                      <input
                        inputMode="decimal"
                        value={tender.amountOrig}
                        onChange={(event) => updateTender(tender.id, { amountOrig: event.target.value })}
                        placeholder="0.00"
                      />
                    </div>
                    {methodNeedsReference(tender.method) ? (
                      <div className="field">
                        <label>Referencia</label>
                        <input
                          value={tender.referenceCode}
                          onChange={(event) => updateTender(tender.id, { referenceCode: event.target.value })}
                          placeholder="No. transferencia / voucher"
                        />
                      </div>
                    ) : (
                      <div className="field tender-spacer" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="icon-button tender-remove"
                      aria-label={`Quitar forma de pago ${index + 1}`}
                      onClick={() =>
                        setTenders((current) => current.filter((item) => item.id !== tender.id))
                      }
                    >
                      <Icon name="x" size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Crédito y excepciones</h2>
              <p className="muted">El saldo a crédito vence a 30 días calendario desde la entrega.</p>
            </div>
          </header>
          {customer?.creditEnabled ? (
            <div className="form-stack">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={useCredit}
                  onChange={(event) => setUseCredit(event.target.checked)}
                />
                <span>
                  Aplicar la diferencia como saldo a crédito (CxC)
                  <small>
                    Cupo del cliente: {formatMoney(customer.creditLimitNio, 'NIO')}. El servidor valida cupo, saldos
                    vencidos y límite de forma atómica.
                  </small>
                </span>
              </label>
              {useCredit && role === 'ADMIN' && (
                <div className="field">
                  <label htmlFor="credit-exception-reason">Motivo de excepción (opcional, solo si hay saldo vencido)</label>
                  <textarea
                    id="credit-exception-reason"
                    value={creditExceptionReason}
                    onChange={(event) => setCreditExceptionReason(event.target.value)}
                    maxLength={300}
                    placeholder="Ej.: cliente con acuerdo de pago autorizado por gerencia"
                  />
                  <span className="field-hint">
                    Si el cliente tiene saldo vencido, solo ADMIN puede autorizar el nuevo crédito con motivo. Queda
                    auditado.
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="field-hint">
              {customer
                ? 'Este cliente no tiene crédito habilitado. Un administrador puede habilitarlo desde Clientes.'
                : 'Selecciona un cliente para consultar si tiene crédito habilitado.'}
            </p>
          )}
        </section>
      </div>

      <aside className="payment-summary">
        <section className="panel">
          <header className="panel-header">
            <div>
              <p className="eyebrow">Resumen del cobro</p>
              <h2>Totales</h2>
            </div>
          </header>
          <div className="quote-breakdown">
            <div className="quote-line">
              <span>Guías seleccionadas</span>
              <strong>{selectedShipments.length}</strong>
            </div>
            <div className="quote-line">
              <span>Total a aplicar</span>
              <strong>{formatMoney(totalAllocations, 'NIO')}</strong>
            </div>
            <div className="quote-line">
              <span>Recibido neto NIO</span>
              <strong>{formatMoney(receivedNio, 'NIO')}</strong>
            </div>
            <div className="quote-line">
              <span>Recibido neto USD</span>
              <strong>{formatMoney(receivedUsd, 'USD')}</strong>
            </div>
            <div className="quote-line total">
              <span>{useCredit ? 'Crédito solicitado (estimado)' : 'Diferencia'}</span>
              <strong>
                {useCredit
                  ? `${formatMoney(Math.max(0, totalAllocations - receivedNio), 'NIO')} aprox.`
                  : formatMoney(totalAllocations - receivedNio, 'NIO')}
              </strong>
            </div>
          </div>
          <p className="field-hint">
            La conversión USD→NIO, el vuelto, el diferencial cambiario y el saldo exacto a crédito se calculan en el
            servidor usando la tasa oficial vigente.
          </p>

          {error && (
            <p className="alert alert-error" role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}

          {cashRequiredButClosed && (
            <p className="alert alert-warning">
              <Icon name="alert" size={16} />
              {ERROR_MESSAGES.CASH_SESSION_REQUIRED}
            </p>
          )}

          <button type="submit" className="btn btn-accent btn-block" disabled={busy}>
            <Icon name="receipt" size={18} />
            {busy ? 'Registrando cobro…' : 'Registrar pago'}
          </button>
          <p className="field-hint">
            Se genera un comprobante interno con número REC- y su asiento contable. Reintentar el mismo cobro no lo
            duplica.
          </p>
        </section>
      </aside>
    </form>
  );
}

interface ReceivablesTabProps {
  token: string;
  branchId: string;
  onUnauthorized: () => void;
  onPayCustomer: (customer: Customer) => void;
}

function ReceivablesTab({ token, branchId, onUnauthorized, onPayCustomer }: ReceivablesTabProps) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [ledger, setLedger] = useState<CustomerLedger | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!customer) {
      setLedger(null);
      setError(null);
      setLoading(false);
      return;
    }
    const current = ++requestId.current;
    setLoading(true);
    setError(null);
    api
      .getCustomerLedger(token, customer.id, branchId)
      .then((response) => {
        if (current !== requestId.current) return;
        setLedger(response);
      })
      .catch((err: unknown) => {
        if (current !== requestId.current) return;
        if (handleAuthError(err, onUnauthorized)) return;
        setLedger(null);
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar la cuenta por cobrar.'));
      })
      .finally(() => {
        if (current === requestId.current) setLoading(false);
      });
  }, [customer, token, branchId, onUnauthorized]);

  return (
    <div className="view-stack">
      <section className="panel">
        <header className="panel-header">
          <div>
            <h2>Consultar cliente</h2>
            <p className="muted">Busca un cliente para ver sus saldos a crédito y vencimientos.</p>
          </div>
        </header>
        <CustomerPicker token={token} selected={customer} onSelect={setCustomer} onUnauthorized={onUnauthorized} />
      </section>

      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}

      {!customer ? (
        <section className="panel">
          <div className="empty-state compact">
            <span className="empty-icon accent">
              <Icon name="chart" size={26} />
            </span>
            <h3>Cuentas por cobrar</h3>
            <p>Selecciona un cliente para consultar su saldo total y partidas vencidas.</p>
          </div>
        </section>
      ) : loading ? (
        <div className="loading-block">Cargando cuenta por cobrar…</div>
      ) : ledger ? (
        <>
          {Number(ledger.summary.overdueBalanceNio) > 0 && (
            <p className="alert alert-warning" role="alert">
              <Icon name="alert" size={16} />
              Este cliente tiene {formatMoney(ledger.summary.overdueBalanceNio, 'NIO')} vencido. Un nuevo crédito queda
              bloqueado salvo autorización de un administrador con motivo.
            </p>
          )}
          <section className="panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">
                  {ledger.customer.code} · {ledger.customer.fullName}
                </p>
                <h2>Estado de cuenta por cobrar</h2>
                <p className="muted">
                  {ledger.customer.creditEnabled
                    ? `Crédito habilitado · cupo ${formatMoney(ledger.customer.creditLimitNio, 'NIO')}`
                    : 'Crédito no habilitado · solo consulta y cobro'}
                </p>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => onPayCustomer(customer)}>
                <Icon name="receipt" size={18} />
                Registrar pago
              </button>
            </header>
            <div className="summary-grid">
              <div>
                <span>Saldo total</span>
                <strong>{formatMoney(ledger.summary.totalBalanceNio, 'NIO')}</strong>
              </div>
              <div>
                <span>Saldo vencido</span>
                <strong>{formatMoney(ledger.summary.overdueBalanceNio, 'NIO')}</strong>
              </div>
              <div>
                <span>Partidas abiertas</span>
                <strong>{ledger.summary.openEntries}</strong>
              </div>
              <div>
                <span>Cupo de crédito</span>
                <strong>{formatMoney(ledger.customer.creditLimitNio, 'NIO')}</strong>
              </div>
            </div>

            {ledger.entries.length === 0 ? (
              <div className="empty-state compact">
                <span className="empty-icon">
                  <Icon name="check" size={24} />
                </span>
                <h3>Sin saldo pendiente</h3>
                <p>Este cliente no tiene partidas abiertas en la sucursal activa.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Guía</th>
                      <th>Descripción</th>
                      <th>Vencimiento</th>
                      <th>Monto</th>
                      <th>Pagado</th>
                      <th>Saldo</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <strong className="mono">{entry.shipmentTrackingCode ?? '—'}</strong>
                          {entry.receiptNumber && <span className="cell-sub">Recibo {entry.receiptNumber}</span>}
                        </td>
                        <td>{entry.description ?? entry.entryType}</td>
                        <td>{entry.dueDate ? formatDate(entry.dueDate) : 'Sin vencimiento'}</td>
                        <td className="tabular">{formatMoney(entry.amountBaseNio, 'NIO')}</td>
                        <td className="tabular">{formatMoney(entry.paidBaseNio, 'NIO')}</td>
                        <td className="tabular">
                          <strong>{formatMoney(entry.balanceNio, 'NIO')}</strong>
                        </td>
                        <td>
                          <span className={`badge badge-${ledgerStatusTone(entry.status, entry.isOverdue)}`}>
                            {entry.isOverdue ? 'Vencida' : ledgerStatusLabel(entry.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

interface HistoryTabProps {
  token: string;
  branchId: string;
  onUnauthorized: () => void;
}

function HistoryTab({ token, branchId, onUnauthorized }: HistoryTabProps) {
  const [payments, setPayments] = useState<PaymentListItem[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 10, total: 0, pages: 0 });
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [selectedCustomerName, setSelectedCustomerName] = useState<string | undefined>(undefined);
  const requestId = useRef(0);

  useEffect(() => {
    setPage(1);
  }, [branchId]);

  useEffect(() => {
    const current = ++requestId.current;
    setLoading(true);
    setError(null);
    api
      .listPayments(token, { branchId, page, limit: 10 })
      .then((response) => {
        if (current !== requestId.current) return;
        setPayments(response.payments);
        setPagination(response.pagination);
      })
      .catch((err: unknown) => {
        if (current !== requestId.current) return;
        if (handleAuthError(err, onUnauthorized)) return;
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar el historial de pagos.'));
      })
      .finally(() => {
        if (current === requestId.current) setLoading(false);
      });
  }, [token, branchId, page, reloadTick, onUnauthorized]);

  async function openReceipt(payment: PaymentListItem) {
    setDetailLoadingId(payment.id);
    setError(null);
    try {
      const response = await api.getPayment(token, payment.id);
      setSelectedPayment(response.payment);
      setSelectedCustomerName(payment.customer.fullName);
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo abrir el comprobante.'));
    } finally {
      setDetailLoadingId(null);
    }
  }

  return (
    <div className="view-stack">
      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}
      <section className="panel">
        <header className="panel-header">
          <div>
            <h2>Historial de pagos</h2>
            <p className="muted">Comprobantes emitidos en la sucursal activa.</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setReloadTick((current) => current + 1)}
          >
            <Icon name="refresh" size={16} />
            Actualizar
          </button>
        </header>

        {loading ? (
          <div className="loading-block">Cargando pagos…</div>
        ) : payments.length === 0 ? (
          <div className="empty-state compact">
            <span className="empty-icon accent">
              <Icon name="receipt" size={26} />
            </span>
            <h3>Aún no hay pagos registrados</h3>
            <p>Los cobros aparecerán aquí con su número REC- y su comprobante.</p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Recibo</th>
                    <th>Fecha</th>
                    <th>Cliente</th>
                    <th>Total aplicado</th>
                    <th>Crédito CxC</th>
                    <th>Vencimiento</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {payments.map((payment) => (
                    <tr key={payment.id}>
                      <td>
                        <strong className="mono">{payment.receiptNumber}</strong>
                      </td>
                      <td>{formatDate(payment.createdAt)}</td>
                      <td>
                        {payment.customer.fullName}
                        <span className="cell-sub">{payment.customer.code}</span>
                      </td>
                      <td className="tabular">
                        <strong>{formatMoney(payment.totalAppliedNio, 'NIO')}</strong>
                      </td>
                      <td className="tabular">
                        {Number(payment.creditAmountNio) > 0 ? (
                          <span className="badge badge-warning">{formatMoney(payment.creditAmountNio, 'NIO')}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{payment.dueDate ? formatDate(payment.dueDate) : '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={detailLoadingId === payment.id}
                          onClick={() => void openReceipt(payment)}
                        >
                          <Icon name="fileText" size={15} />
                          {detailLoadingId === payment.id ? 'Abriendo…' : 'Ver recibo'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="table-footer pagination">
              <span>
                {pagination.total} {pagination.total === 1 ? 'pago' : 'pagos'} · Página {pagination.page} de{' '}
                {Math.max(1, pagination.pages)}
              </span>
              <div className="pagination-buttons">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  <Icon name="chevronLeft" size={16} />
                  Anterior
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pagination.page >= pagination.pages || loading}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Siguiente
                  <Icon name="chevronRight" size={16} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>

      {selectedPayment && (
        <Modal
          title={`Recibo ${selectedPayment.receiptNumber}`}
          subtitle="Comprobante de pago interno"
          onClose={() => setSelectedPayment(null)}
          size="lg"
          footer={
            <button type="button" className="btn btn-secondary" onClick={() => setSelectedPayment(null)}>
              Cerrar
            </button>
          }
        >
          <PaymentReceipt payment={selectedPayment} customerName={selectedCustomerName} />
        </Modal>
      )}
    </div>
  );
}

interface PaymentsViewProps {
  token: string;
  role: string;
  branchId: string;
  branchName: string;
  onUnauthorized: () => void;
  onNavigateCash: () => void;
}

type PaymentsTab = 'new' | 'receivables' | 'history';

export function PaymentsView({
  token,
  role,
  branchId,
  branchName,
  onUnauthorized,
  onNavigateCash,
}: PaymentsViewProps) {
  const [tab, setTab] = useState<PaymentsTab>('new');
  const [presetCustomer, setPresetCustomer] = useState<Customer | null>(null);

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Cobros y cartera</p>
          <h1>Pagos</h1>
          <p className="muted">
            Cobros mixtos en {branchName}, control de crédito CxC y comprobantes internos con numeración REC-.
          </p>
        </div>
      </header>

      <div className="tab-bar" role="tablist" aria-label="Secciones de pagos">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'new'}
          className={`tab-button ${tab === 'new' ? 'active' : ''}`}
          onClick={() => setTab('new')}
        >
          <Icon name="cash" size={17} />
          Nuevo pago
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'receivables'}
          className={`tab-button ${tab === 'receivables' ? 'active' : ''}`}
          onClick={() => setTab('receivables')}
        >
          <Icon name="chart" size={17} />
          Cuentas por cobrar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          className={`tab-button ${tab === 'history' ? 'active' : ''}`}
          onClick={() => setTab('history')}
        >
          <Icon name="receipt" size={17} />
          Historial
        </button>
      </div>

      {tab === 'new' && (
        <NewPaymentTab
          token={token}
          role={role}
          branchId={branchId}
          initialCustomer={presetCustomer}
          onUnauthorized={onUnauthorized}
          onNavigateCash={onNavigateCash}
          onGoHistory={() => setTab('history')}
        />
      )}
      {tab === 'receivables' && (
        <ReceivablesTab
          token={token}
          branchId={branchId}
          onUnauthorized={onUnauthorized}
          onPayCustomer={(customer) => {
            setPresetCustomer(customer);
            setTab('new');
          }}
        />
      )}
      {tab === 'history' && <HistoryTab token={token} branchId={branchId} onUnauthorized={onUnauthorized} />}
    </div>
  );
}
