import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type CashSession,
  type CodPaymentAcctCode,
  type CodSettlement,
  type PendingCodSettlement,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { describeError, formatDateTime, formatMoney } from '../lib/format';

type Tab = 'pending' | 'settlements';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  VALIDATION_ERROR: 'Revisa los datos de la liquidación.',
  SHIPMENT_NOT_FOUND: 'La guía ya no existe.',
  COD_NOT_COLLECTED: 'El COD aún no ha sido cobrado.',
  COD_ALREADY_SETTLED: 'Este COD ya fue liquidado.',
  CASH_SESSION_REQUIRED: 'Para pagar en efectivo necesitas una caja abierta en esta sucursal.',
  CASH_SESSION_NOT_FOUND: 'La sesión de caja ya no existe. Actualiza la vista de Caja.',
  CASH_SESSION_CLOSED: 'La sesión de caja ya está cerrada.',
  CASH_SESSION_FORBIDDEN: 'La sesión de caja pertenece a otro usuario.',
  CASH_SESSION_BRANCH_MISMATCH: 'La sesión de caja pertenece a otra sucursal.',
  INVALID_COD_COMMISSION: 'La comisión no es válida. Debe estar entre 0 y el monto COD.',
  CAJERO_CASH_ONLY: 'El rol CAJERO solo puede liquidar COD por caja.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

interface AccountOption {
  code: CodPaymentAcctCode;
  label: string;
  cash: boolean;
}

const ACCOUNT_OPTIONS: AccountOption[] = [
  { code: '1102.01', label: '1102.01 Bancos NIO', cash: false },
  { code: '1101.01', label: '1101.01 Caja NIO', cash: true },
];

function accountLabel(code: string): string {
  return ACCOUNT_OPTIONS.find((option) => option.code === code)?.label ?? code;
}

export function CodSettlementsView({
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
  const [tab, setTab] = useState<Tab>('pending');
  const [pending, setPending] = useState<PendingCodSettlement[]>([]);
  const [settlements, setSettlements] = useState<CodSettlement[]>([]);
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [settleTarget, setSettleTarget] = useState<PendingCodSettlement | null>(null);

  const canUseCash = role === 'ADMIN' || role === 'CAJERO';

  const load = useCallback(
    async (target: Tab) => {
      setLoading(true);
      setError(null);
      try {
        if (target === 'pending') {
          const result = await api.listPendingCodSettlements(token, branchId);
          setPending(result.pending);
        } else {
          const result = await api.listCodSettlements(token, { branchId });
          setSettlements(result.settlements);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar la información de liquidaciones COD.'));
      } finally {
        setLoading(false);
      }
    },
    [token, branchId, onUnauthorized],
  );

  useEffect(() => {
    setNotice(null);
    void load(tab);
  }, [load, tab]);

  useEffect(() => {
    setSession(null);
    setSessionError(null);
    if (!canUseCash) return;
    let cancelled = false;
    api
      .getCurrentCashSession(token, branchId)
      .then((result) => {
        if (cancelled) return;
        setSession(result.session);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setSession(null);
        setSessionError(describeError(err, ERROR_MESSAGES, 'No se pudo consultar la caja abierta.'));
      });
    return () => {
      cancelled = true;
    };
  }, [token, branchId, canUseCash, onUnauthorized]);

  function notify(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 5000);
  }

  async function handleSettled() {
    setSettleTarget(null);
    notify('Liquidación COD registrada y contabilizada correctamente.');
    await load('pending');
    await load('settlements');
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Comercios y recaudo COD</p>
          <h1>Liquidaciones COD</h1>
          <p className="muted">
            Recaudo COD (pasivo 2103.01) pendiente de liquidar a comercios en {branchName}, con comisión y pago por
            banco o caja.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load(tab)} disabled={loading}>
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

      <div className="tab-bar" role="tablist" aria-label="Secciones de liquidaciones COD">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pending'}
          className={`tab-button ${tab === 'pending' ? 'active' : ''}`}
          onClick={() => setTab('pending')}
        >
          Pendientes
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'settlements'}
          className={`tab-button ${tab === 'settlements' ? 'active' : ''}`}
          onClick={() => setTab('settlements')}
        >
          Liquidaciones
        </button>
      </div>

      {tab === 'pending' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>COD pendientes de liquidar</h2>
              <p className="muted">
                {canUseCash && session
                  ? `Sesión de caja abierta: ${formatDateTime(session.openedAt)}`
                  : canUseCash
                    ? 'Sin sesión de caja abierta para tu usuario en esta sucursal.'
                    : 'El CONTADOR liquida COD solo por banco.'}
              </p>
            </div>
          </div>
          {loading ? (
            <div className="loading-block">Cargando pendientes…</div>
          ) : pending.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="check" size={28} />
              </span>
              <h3>Sin COD pendientes</h3>
              <p>No hay guías COD por liquidar en la sucursal activa.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Guía</th>
                    <th>Cliente</th>
                    <th>Flete</th>
                    <th>COD</th>
                    <th>Pagado flete</th>
                    <th>COD cobrado</th>
                    <th>Entregada</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {pending.map((item) => {
                    const collected = Number(item.codCollectedNio) > 0;
                    return (
                      <tr key={item.shipmentId}>
                        <td>
                          <strong className="mono">{item.trackingCode}</strong>
                        </td>
                        <td>{item.customerName ?? 'Sin cliente'}</td>
                        <td className="tabular">{formatMoney(item.totalBaseNio, 'NIO')}</td>
                        <td className="tabular">
                          <strong>{formatMoney(item.codAmountNio, 'NIO')}</strong>
                        </td>
                        <td className="tabular">{formatMoney(item.paidBaseNio, 'NIO')}</td>
                        <td className="tabular">{formatMoney(item.codCollectedNio, 'NIO')}</td>
                        <td>{item.deliveredAt ? formatDateTime(item.deliveredAt) : '—'}</td>
                        <td className="cell-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={!collected}
                            onClick={() => setSettleTarget(item)}
                          >
                            Liquidar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'settlements' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Liquidaciones realizadas</h2>
              <p className="muted">Pagos a comercios por COD recaudado, con comisión y cuenta de pago.</p>
            </div>
          </div>
          {loading ? (
            <div className="loading-block">Cargando liquidaciones…</div>
          ) : settlements.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="receipt" size={28} />
              </span>
              <h3>Sin liquidaciones registradas</h3>
              <p>Las liquidaciones COD aparecerán aquí con su comisión y cuenta de pago.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Guía</th>
                    <th>Cliente</th>
                    <th>Bruto</th>
                    <th>Comisión</th>
                    <th>Neto pagado</th>
                    <th>Cuenta</th>
                    <th>Fecha</th>
                    <th>Liquidado por</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((settlement) => (
                    <tr key={settlement.id}>
                      <td>
                        <strong className="mono">{settlement.trackingCode}</strong>
                      </td>
                      <td>{settlement.customerName}</td>
                      <td className="tabular">{formatMoney(settlement.grossCodNio, 'NIO')}</td>
                      <td className="tabular">{formatMoney(settlement.commissionNio, 'NIO')}</td>
                      <td className="tabular">
                        <strong>{formatMoney(settlement.netPayableNio, 'NIO')}</strong>
                      </td>
                      <td>{accountLabel(settlement.paymentAcctCode)}</td>
                      <td>{formatDateTime(settlement.settledAt)}</td>
                      <td>
                        <span className="cell-sub">{settlement.settledById}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {settleTarget && (
        <SettleCodModal
          token={token}
          role={role}
          session={session}
          sessionError={sessionError}
          pending={settleTarget}
          onClose={() => setSettleTarget(null)}
          onSettled={handleSettled}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

function SettleCodModal({
  token,
  role,
  session,
  sessionError,
  pending,
  onClose,
  onSettled,
  onUnauthorized,
}: {
  token: string;
  role: string;
  session: CashSession | null;
  sessionError: string | null;
  pending: PendingCodSettlement;
  onClose: () => void;
  onSettled: () => void | Promise<void>;
  onUnauthorized: () => void;
}) {
  const gross = Number(pending.codAmountNio);
  const isCajero = role === 'CAJERO';
  const isContador = role === 'CONTADOR';
  const availableAccounts = ACCOUNT_OPTIONS.filter((option) => {
    if (isCajero) return option.cash;
    if (isContador) return !option.cash;
    return true;
  });
  const [commission, setCommission] = useState('0.00');
  const [accountCode, setAccountCode] = useState<CodPaymentAcctCode>(isCajero ? '1101.01' : '1102.01');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commissionNumber = moneyPattern.test(commission.trim()) ? Number(commission) : NaN;
  const commissionValid =
    Number.isFinite(commissionNumber) && commissionNumber >= 0 && commissionNumber <= gross + 0.005;
  const net = commissionValid ? Math.max(0, gross - commissionNumber) : gross;
  const isCashAccount = accountCode === '1101.01';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!commissionValid) {
      setError('La comisión debe estar entre 0 y el monto COD, con hasta 2 decimales.');
      return;
    }
    if (isCashAccount && !session) {
      setError(ERROR_MESSAGES.CASH_SESSION_REQUIRED);
      return;
    }
    setSubmitting(true);
    try {
      await api.createCodSettlement(token, {
        shipmentId: pending.shipmentId,
        commissionNio: commissionNumber.toFixed(2),
        paymentAcctCode: accountCode,
        cashSessionId: isCashAccount && session ? session.id : null,
      });
      await onSettled();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo liquidar el COD.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={`Liquidar COD · ${pending.trackingCode}`}
      subtitle={`${pending.customerName ?? 'Sin cliente'} · COD ${formatMoney(pending.codAmountNio, 'NIO')}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="cod-settle-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Liquidando…' : 'Confirmar liquidación'}
          </button>
        </>
      }
    >
      <form id="cod-settle-form" className="form-stack" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <div className="quote-breakdown">
          <div className="quote-line">
            <span>Monto COD (bruto)</span>
            <strong>{formatMoney(gross, 'NIO')}</strong>
          </div>
          <div className="quote-line">
            <span>Comisión de recaudo</span>
            <strong>{formatMoney(commissionNumber, 'NIO')}</strong>
          </div>
          <div className="quote-line total">
            <span>Neto a pagar al comercio</span>
            <strong>{formatMoney(net, 'NIO')}</strong>
          </div>
        </div>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="cod-commission">Comisión (NIO)</label>
            <input
              id="cod-commission"
              inputMode="decimal"
              placeholder="0.00"
              value={commission}
              onChange={(event) => setCommission(event.target.value)}
            />
            <span className="field-hint">Debe estar entre 0 y el monto COD. Se acredita a 4101.03.</span>
          </div>
          <div className="field">
            <label htmlFor="cod-account">Cuenta de pago</label>
            <select
              id="cod-account"
              value={accountCode}
              onChange={(event) => setAccountCode(event.target.value as CodPaymentAcctCode)}
            >
              {availableAccounts.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
            {isCashAccount && (
              <span className="field-hint">
                {session
                  ? `Se descontará de tu sesión de caja abierta (${formatDateTime(session.openedAt)}).`
                  : sessionError ?? 'No tienes una caja abierta en esta sucursal.'}
              </span>
            )}
          </div>
        </div>
        <p className="muted">
          Se debita 2103.01 por el COD bruto, se acredita 4101.03 por la comisión y la cuenta de pago por el neto.
        </p>
      </form>
    </Modal>
  );
}
