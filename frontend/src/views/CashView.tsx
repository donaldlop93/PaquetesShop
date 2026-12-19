import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type CashSession, type ClosedCashSession } from '../api';
import { Icon } from '../components/Icon';
import { describeError, formatDateTime, formatMoney } from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  BRANCH_INACTIVE: 'La sucursal no está activa.',
  OPEN_CASH_SESSION_EXISTS: 'Ya tienes una sesión de caja abierta en esta sucursal.',
  CASH_SESSION_NOT_FOUND: 'La sesión de caja ya no existe.',
  CASH_SESSION_ALREADY_CLOSED: 'Esta sesión de caja ya fue cerrada.',
  CASHIER_EMPLOYEE_PROFILE_REQUIRED:
    'Tu usuario no tiene ficha de empleado. Un administrador debe crearla antes de cerrar caja con faltante.',
  EXCHANGE_RATE_NOT_FOUND: 'No hay una tasa de cambio registrada para valorar el faltante en USD.',
  VALIDATION_ERROR: 'Revisa los montos: usa números positivos con hasta 2 decimales.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const MONEY_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

function varianceNotice(value: string | null): { tone: 'success' | 'warning' | 'error'; text: string } {
  if (value === null) return { tone: 'success', text: 'Sin diferencia.' };
  const numeric = Number(value);
  if (Math.abs(numeric) < 0.005) return { tone: 'success', text: 'Caja cuadrada.' };
  if (numeric < 0) return { tone: 'error', text: 'Faltante registrado como cuenta por cobrar del empleado.' };
  return { tone: 'warning', text: 'Sobrante registrado como pasivo pendiente de revisión.' };
}

interface CashViewProps {
  token: string;
  branchId: string;
  branchName: string;
  onUnauthorized: () => void;
}

export function CashView({ token, branchId, branchName, onUnauthorized }: CashViewProps) {
  const [session, setSession] = useState<CashSession | null>(null);
  const [closed, setClosed] = useState<ClosedCashSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openingNio, setOpeningNio] = useState('0.00');
  const [openingUsd, setOpeningUsd] = useState('0.00');
  const [countedNio, setCountedNio] = useState('');
  const [countedUsd, setCountedUsd] = useState('');
  const branchRef = useRef(branchId);
  branchRef.current = branchId;
  const loadRequestRef = useRef(0);

  const loadCurrent = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setError(null);
    setSession(null);
    try {
      const result = await api.getCurrentCashSession(token, branchId);
      if (requestId !== loadRequestRef.current) return;
      setSession(result.session);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (requestId !== loadRequestRef.current) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo consultar la sesión de caja.'));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [token, branchId, onUnauthorized]);

  useEffect(() => {
    loadRequestRef.current += 1;
    const requestId = loadRequestRef.current;
    setClosed(null);
    setNotice(null);
    setSession(null);
    setLoading(true);
    setError(null);
    setOpeningNio('0.00');
    setOpeningUsd('0.00');
    setCountedNio('');
    setCountedUsd('');
    api
      .getCurrentCashSession(token, branchId)
      .then((result) => {
        if (requestId === loadRequestRef.current) setSession(result.session);
      })
      .catch((err: unknown) => {
        if (requestId !== loadRequestRef.current) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo consultar la sesión de caja.'));
      })
      .finally(() => {
        if (requestId === loadRequestRef.current) setLoading(false);
      });
    return () => {
      loadRequestRef.current += 1;
    };
  }, [token, branchId, onUnauthorized]);

  async function handleOpen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const nio = openingNio.trim();
    const usd = openingUsd.trim();
    if (!MONEY_PATTERN.test(nio) || !MONEY_PATTERN.test(usd)) {
      setError(ERROR_MESSAGES.VALIDATION_ERROR);
      return;
    }
    const submittedBranchId = branchId;
    setBusy(true);
    try {
      const result = await api.openCashSession(token, {
        branchId: submittedBranchId,
        openingCashNio: nio,
        openingCashUsd: usd,
      });
      if (branchRef.current !== submittedBranchId) return;
      loadRequestRef.current += 1;
      setSession(result.session);
      setNotice('Sesión de caja abierta. El efectivo recibido se irá sumando a tu gaveta.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (branchRef.current !== submittedBranchId) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo abrir la sesión de caja.'));
    } finally {
      if (branchRef.current === submittedBranchId) setBusy(false);
    }
  }

  async function handleClose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setError(null);
    setNotice(null);
    const nio = countedNio.trim();
    const usd = countedUsd.trim();
    if (!MONEY_PATTERN.test(nio) || !MONEY_PATTERN.test(usd)) {
      setError('Ingresa el conteo real de NIO y USD con hasta 2 decimales.');
      return;
    }
    const submittedBranchId = branchId;
    setBusy(true);
    try {
      const result = await api.closeCashSession(token, session.id, {
        countedCashNio: nio,
        countedCashUsd: usd,
      });
      if (branchRef.current !== submittedBranchId) return;
      loadRequestRef.current += 1;
      setClosed(result.session);
      setSession(null);
      setCountedNio('');
      setCountedUsd('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (branchRef.current !== submittedBranchId) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo cerrar la sesión de caja.'));
    } finally {
      if (branchRef.current === submittedBranchId) setBusy(false);
    }
  }

  async function handleNewSession() {
    setClosed(null);
    setError(null);
    setNotice(null);
    setOpeningNio('0.00');
    setOpeningUsd('0.00');
    await loadCurrent();
  }

  if (loading) {
    return <div className="loading-block">Cargando estado de caja…</div>;
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Arqueo ciego</p>
          <h1>Caja de {branchName}</h1>
          <p className="muted">
            Abre tu sesión con el fondo inicial y ciérrala contando el efectivo real. El esperado no se muestra hasta
            confirmar el arqueo.
          </p>
        </div>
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

      {closed ? (
        <section className="panel cash-panel">
          <header className="panel-header">
            <div>
              <p className="eyebrow">Cierre completado</p>
              <h2>Arqueo de caja</h2>
              <p className="muted">Sesión cerrada el {formatDateTime(closed.closedAt)}.</p>
            </div>
            <span className="badge badge-neutral">CERRADA</span>
          </header>

          <div className="cash-summary-grid">
            {[
              {
                currency: 'NIO',
                opening: closed.openingCashNio,
                expected: closed.expectedCashNio,
                counted: closed.countedCashNio,
                variance: closed.varianceNio,
              },
              {
                currency: 'USD',
                opening: closed.openingCashUsd,
                expected: closed.expectedCashUsd,
                counted: closed.countedCashUsd,
                variance: closed.varianceUsd,
              },
            ].map((row) => {
              const noticeRow = varianceNotice(row.variance);
              return (
                <article key={row.currency} className="cash-currency-card">
                  <div className="cash-currency-head">
                    <strong>{row.currency}</strong>
                    <span className="muted">Fondo inicial {formatMoney(row.opening, row.currency)}</span>
                  </div>
                  <dl className="cash-detail-list">
                    <div>
                      <dt>Esperado</dt>
                      <dd>{formatMoney(row.expected, row.currency)}</dd>
                    </div>
                    <div>
                      <dt>Contado</dt>
                      <dd>{formatMoney(row.counted, row.currency)}</dd>
                    </div>
                    <div>
                      <dt>Diferencia</dt>
                      <dd className="tabular">{formatMoney(row.variance, row.currency)}</dd>
                    </div>
                  </dl>
                  <p className={`alert ${noticeRow.tone === 'success' ? 'alert-success' : noticeRow.tone === 'warning' ? 'alert-warning' : 'alert-error'}`}>
                    {noticeRow.text}
                  </p>
                </article>
              );
            })}
          </div>

          <div className="cash-actions">
            <button type="button" className="btn btn-primary" onClick={() => void handleNewSession()}>
              <Icon name="plus" size={18} />
              Abrir nueva sesión
            </button>
          </div>
        </section>
      ) : session ? (
        <div className="cash-layout">
          <section className="panel cash-panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">Sesión activa</p>
                <h2>Caja abierta</h2>
                <p className="muted">Abierta el {formatDateTime(session.openedAt)}.</p>
              </div>
              <span className="badge badge-success">ABIERTA</span>
            </header>
            <div className="summary-grid">
              <div>
                <span>Fondo inicial NIO</span>
                <strong>{formatMoney(session.openingCashNio, 'NIO')}</strong>
              </div>
              <div>
                <span>Fondo inicial USD</span>
                <strong>{formatMoney(session.openingCashUsd, 'USD')}</strong>
              </div>
              <div>
                <span>Sucursal</span>
                <strong>{branchName}</strong>
              </div>
              <div>
                <span>Estado</span>
                <strong>Abierta</strong>
              </div>
            </div>
          </section>

          <section className="panel cash-panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">Cierre ciego</p>
                <h2>Arqueo de caja</h2>
                <p className="muted">
                  Cuenta físicamente billetes y monedas. El sistema calculará el esperado y la diferencia al confirmar.
                </p>
              </div>
            </header>
            <p className="alert alert-warning">
              <Icon name="alert" size={16} />
              Durante el cierre no se muestra el efectivo esperado. Si falta dinero se registra una cuenta por cobrar
              del empleado; si sobra, queda como pasivo pendiente de revisión.
            </p>
            <form className="form-stack" onSubmit={(event) => void handleClose(event)}>
              <div className="form-grid two">
                <div className="field">
                  <label htmlFor="counted-nio">Efectivo contado NIO</label>
                  <input
                    id="counted-nio"
                    inputMode="decimal"
                    value={countedNio}
                    onChange={(event) => setCountedNio(event.target.value)}
                    placeholder="0.00"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="counted-usd">Efectivo contado USD</label>
                  <input
                    id="counted-usd"
                    inputMode="decimal"
                    value={countedUsd}
                    onChange={(event) => setCountedUsd(event.target.value)}
                    placeholder="0.00"
                    required
                  />
                </div>
              </div>
              <div className="cash-actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <Icon name="check" size={18} />
                  {busy ? 'Cerrando caja…' : 'Confirmar arqueo y cerrar caja'}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : (
        <section className="panel cash-panel">
          <header className="panel-header">
            <div>
              <p className="eyebrow">Apertura de caja</p>
              <h2>No tienes una sesión abierta en {branchName}</h2>
              <p className="muted">Registra el fondo inicial con el que comienzas a recibir efectivo en esta sucursal.</p>
            </div>
          </header>
          <form className="form-stack" onSubmit={(event) => void handleOpen(event)}>
            <div className="form-grid two">
              <div className="field">
                <label htmlFor="opening-nio">Fondo inicial NIO</label>
                <input
                  id="opening-nio"
                  inputMode="decimal"
                  value={openingNio}
                  onChange={(event) => setOpeningNio(event.target.value)}
                  placeholder="0.00"
                  required
                />
                <span className="field-hint">Efectivo en córdobas al iniciar el turno.</span>
              </div>
              <div className="field">
                <label htmlFor="opening-usd">Fondo inicial USD</label>
                <input
                  id="opening-usd"
                  inputMode="decimal"
                  value={openingUsd}
                  onChange={(event) => setOpeningUsd(event.target.value)}
                  placeholder="0.00"
                  required
                />
                <span className="field-hint">Efectivo en dólares al iniciar el turno.</span>
              </div>
            </div>
            <div className="cash-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Icon name="cash" size={18} />
                {busy ? 'Abriendo caja…' : 'Abrir sesión de caja'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
