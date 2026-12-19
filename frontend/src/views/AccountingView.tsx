import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type Account,
  type ExchangeRate,
  type JournalEntry,
  type JournalEntryInput,
  type JournalLine,
  type JournalLineInput,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import {
  accountTypeLabel,
  describeError,
  formatDate,
  formatDateTime,
  formatMoney,
  journalStatusLabel,
  journalStatusTone,
  nicaraguaTodayDateOnly,
} from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  VALIDATION_ERROR: 'Revisa los datos: montos, fechas y descripciones son obligatorios.',
  INVALID_JOURNAL_LINE: 'Cada línea debe tener débito o crédito positivo, no ambos.',
  INVALID_ACCOUNT: 'Cuenta contable inexistente o no permite movimientos.',
  UNBALANCED_ENTRY: 'El asiento no está cuadrado: débitos y créditos deben coincidir.',
  ACCOUNTING_PERIOD_CLOSED: 'El período contable está cerrado y no acepta movimientos.',
  JOURNAL_ENTRY_NOT_FOUND: 'El asiento ya no existe.',
  JOURNAL_ENTRY_ALREADY_REVERSED: 'El asiento ya fue reversado.',
  JOURNAL_ENTRY_NOT_POSTED: 'Solo se puede reversar un asiento contabilizado.',
  EXCHANGE_RATE_NOT_FOUND: 'No hay una tasa de cambio registrada.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const RATE_PATTERN = /^(?:0*[1-9]\d*)(?:\.\d{1,4})?$/;
const MONEY_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

function handleAuthError(err: unknown, onUnauthorized: () => void): boolean {
  if (err instanceof ApiError && err.status === 401) {
    onUnauthorized();
    return true;
  }
  return false;
}

function sumSide(lines: JournalLine[] | undefined, side: 'debitBase' | 'creditBase'): number {
  return (lines ?? []).reduce((total, line) => total + Number(line[side]), 0);
}

function entryTotal(entry: JournalEntry): string {
  return sumSide(entry.lines, 'debitBase').toFixed(2);
}

interface DraftLine {
  key: string;
  accountCode: string;
  debit: string;
  credit: string;
  memo: string;
}

function emptyDraftLine(): DraftLine {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    accountCode: '',
    debit: '',
    credit: '',
    memo: '',
  };
}

interface AccountingViewProps {
  token: string;
  branchId: string;
  branchName: string;
  onUnauthorized: () => void;
}

type Tab = 'rates' | 'entries' | 'accounts';

export function AccountingView({ token, branchId, branchName, onUnauthorized }: AccountingViewProps) {
  const [tab, setTab] = useState<Tab>('rates');
  const [rateToday, setRateToday] = useState<ExchangeRate | null>(null);
  const [rateStale, setRateStale] = useState(false);
  const [rates, setRates] = useState<ExchangeRate[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [entriesPage, setEntriesPage] = useState(1);
  const [entriesPagination, setEntriesPagination] = useState({ page: 1, limit: 10, total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [entriesLoading, setEntriesLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [entriesError, setEntriesError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [rateDate, setRateDate] = useState(nicaraguaTodayDateOnly());
  const [officialRate, setOfficialRate] = useState('');
  const [buyRate, setBuyRate] = useState('');
  const [sellRate, setSellRate] = useState('');
  const [rateSource, setRateSource] = useState('BCN');
  const [rateBusy, setRateBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<JournalEntry | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reverseMode, setReverseMode] = useState(false);
  const [reverseDate, setReverseDate] = useState(nicaraguaTodayDateOnly());
  const [reverseBusy, setReverseBusy] = useState(false);

  const ratesRequestRef = useRef(0);
  const entriesRequestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const branchRef = useRef(branchId);
  branchRef.current = branchId;

  const loadRates = useCallback(async () => {
    const requestId = ++ratesRequestRef.current;
    try {
      const todayPromise = api.getExchangeRateToday(token).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      });
      const [today, history] = await Promise.all([todayPromise, api.listExchangeRates(token)]);
      if (requestId !== ratesRequestRef.current) return;
      setRateToday(today?.exchangeRate ?? null);
      setRateStale(today?.rateStaleAlert ?? false);
      setRates(history.exchangeRates);
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      if (requestId !== ratesRequestRef.current) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar las tasas de cambio.'));
    } finally {
      if (requestId === ratesRequestRef.current) setLoading(false);
    }
  }, [token, onUnauthorized]);

  const loadEntries = useCallback(
    async (page: number) => {
      const requestId = ++entriesRequestRef.current;
      setEntriesLoading(true);
      setEntriesError(null);
      try {
        const response = await api.listJournalEntries(token, { branchId, page, limit: 10 });
        if (requestId !== entriesRequestRef.current) return;
        setEntries(response.journalEntries);
        setEntriesPagination(response.pagination);
      } catch (err) {
        if (handleAuthError(err, onUnauthorized)) return;
        if (requestId !== entriesRequestRef.current) return;
        setEntries([]);
        setEntriesPagination({ page: 1, limit: 10, total: 0, pages: 0 });
        setEntriesError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar los asientos.'));
      } finally {
        if (requestId === entriesRequestRef.current) setEntriesLoading(false);
      }
    },
    [token, branchId, onUnauthorized],
  );

  useEffect(() => {
    void loadRates();
  }, [loadRates]);

  useEffect(() => {
    detailRequestRef.current += 1;
    setDetail(null);
    setDetailLoading(false);
    setReverseMode(false);
    setCreateOpen(false);
    setEntries([]);
    setEntriesPagination({ page: 1, limit: 10, total: 0, pages: 0 });
    setEntriesPage(1);
    void loadEntries(1);
  }, [loadEntries]);

  useEffect(() => {
    let active = true;
    api
      .listAccounts(token)
      .then((response) => {
        if (active) setAccounts(response.accounts);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (handleAuthError(err, onUnauthorized)) return;
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar el catálogo de cuentas.'));
      });
    return () => {
      active = false;
    };
  }, [token, onUnauthorized]);

  const postableAccounts = useMemo(
    () => accounts.filter((account) => account.isActive && account.isPostable),
    [accounts],
  );

  async function handleSaveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const official = officialRate.trim();
    const buy = buyRate.trim();
    const sell = sellRate.trim();
    if (!rateDate || !RATE_PATTERN.test(official) || !RATE_PATTERN.test(buy) || !RATE_PATTERN.test(sell)) {
      setError(ERROR_MESSAGES.VALIDATION_ERROR);
      return;
    }
    setRateBusy(true);
    try {
      const result = await api.upsertExchangeRate(token, {
        rateDate,
        officialRate: official,
        buyRate: buy,
        sellRate: sell,
        source: rateSource.trim() || 'BCN',
      });
      setNotice(`Tasa del ${formatDate(result.exchangeRate.rateDate)} guardada correctamente.`);
      setOfficialRate('');
      setBuyRate('');
      setSellRate('');
      await loadRates();
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo guardar la tasa de cambio.'));
    } finally {
      setRateBusy(false);
    }
  }

  async function openDetail(id: string) {
    const requestId = ++detailRequestRef.current;
    const submittedBranchId = branchId;
    setDetailLoading(true);
    setEntriesError(null);
    setReverseMode(false);
    try {
      const response = await api.getJournalEntry(token, id);
      if (requestId !== detailRequestRef.current || branchRef.current !== submittedBranchId) return;
      setDetail(response.journalEntry);
      setReverseDate(nicaraguaTodayDateOnly());
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      if (requestId !== detailRequestRef.current || branchRef.current !== submittedBranchId) return;
      setEntriesError(describeError(err, ERROR_MESSAGES, 'No se pudo abrir el asiento.'));
    } finally {
      if (requestId === detailRequestRef.current) setDetailLoading(false);
    }
  }

  async function handleReverse() {
    if (!detail) return;
    const submittedBranchId = branchId;
    setReverseBusy(true);
    setEntriesError(null);
    try {
      const response = await api.reverseJournalEntry(token, detail.id, { entryDate: reverseDate });
      if (branchRef.current !== submittedBranchId) return;
      setDetail(null);
      setReverseMode(false);
      setNotice(
        `Asiento ${response.original.entryNumber} reversado con ${response.reversal.entryNumber}.`,
      );
      await loadEntries(entriesPage);
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      if (branchRef.current !== submittedBranchId) return;
      if (
        err instanceof ApiError &&
        (err.code === 'JOURNAL_ENTRY_ALREADY_REVERSED' || err.code === 'JOURNAL_ENTRY_NOT_POSTED')
      ) {
        detailRequestRef.current += 1;
        setDetail(null);
        setReverseMode(false);
        await loadEntries(entriesPage);
      }
      setEntriesError(describeError(err, ERROR_MESSAGES, 'No se pudo reversar el asiento.'));
    } finally {
      setReverseBusy(false);
    }
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Contabilidad bimoneda</p>
          <h1>Contabilidad de {branchName}</h1>
          <p className="muted">
            Tasa oficial Soft-Guard, asientos manuales inmutables y catálogo NIIF. Los períodos cerrados
            rechazan movimientos.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={18} />
          Nuevo asiento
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

      <div className="tab-bar" role="tablist" aria-label="Secciones de contabilidad">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rates'}
          className={`tab-button ${tab === 'rates' ? 'active' : ''}`}
          onClick={() => setTab('rates')}
        >
          Tasa de cambio
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'entries'}
          className={`tab-button ${tab === 'entries' ? 'active' : ''}`}
          onClick={() => setTab('entries')}
        >
          Asientos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'accounts'}
          className={`tab-button ${tab === 'accounts' ? 'active' : ''}`}
          onClick={() => setTab('accounts')}
        >
          Catálogo de cuentas
        </button>
      </div>

      {tab === 'rates' && (
        <div className="accounting-grid">
          <section className="panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">Soft-Guard</p>
                <h2>Tasa vigente</h2>
                <p className="muted">Última tasa registrada con fecha igual o anterior a hoy en Nicaragua.</p>
              </div>
              {rateStale && <span className="badge badge-warning">TASA DESACTUALIZADA</span>}
            </header>
            {loading ? (
              <p className="muted">Consultando tasa…</p>
            ) : rateToday ? (
              <>
                <div className="summary-grid">
                  <article className="summary-card">
                    <span className="muted">Oficial</span>
                    <strong className="tabular">C$ {Number(rateToday.officialRate).toFixed(4)}</strong>
                  </article>
                  <article className="summary-card">
                    <span className="muted">Compra</span>
                    <strong className="tabular">C$ {Number(rateToday.buyRate).toFixed(4)}</strong>
                  </article>
                  <article className="summary-card">
                    <span className="muted">Venta</span>
                    <strong className="tabular">C$ {Number(rateToday.sellRate).toFixed(4)}</strong>
                  </article>
                </div>
                <p className="field-hint">
                  Fecha de tasa: {formatDate(rateToday.rateDate)} · Fuente: {rateToday.source}
                </p>
                {rateStale && (
                  <p className="alert alert-warning">
                    <Icon name="alert" size={16} />
                    No hay tasa registrada para hoy. Registra la tasa BCN para evitar alertas en cotizaciones y
                    pagos.
                  </p>
                )}
              </>
            ) : (
              <p className="alert alert-warning">No hay tasas registradas.</p>
            )}
          </section>

          <section className="panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">Registro manual</p>
                <h2>Guardar tasa BCN</h2>
                <p className="muted">Actualiza la tasa de una fecha o crea una nueva.</p>
              </div>
            </header>
            <form className="form-stack" onSubmit={(event) => void handleSaveRate(event)}>
              <div className="form-grid">
                <label className="field">
                  <span>Fecha</span>
                  <input type="date" value={rateDate} onChange={(event) => setRateDate(event.target.value)} required />
                </label>
                <label className="field">
                  <span>Fuente</span>
                  <input
                    type="text"
                    value={rateSource}
                    maxLength={40}
                    onChange={(event) => setRateSource(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Tasa oficial</span>
                  <input
                    className="mono-input"
                    inputMode="decimal"
                    placeholder="36.6243"
                    value={officialRate}
                    onChange={(event) => setOfficialRate(event.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Compra</span>
                  <input
                    className="mono-input"
                    inputMode="decimal"
                    placeholder="36.5000"
                    value={buyRate}
                    onChange={(event) => setBuyRate(event.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Venta</span>
                  <input
                    className="mono-input"
                    inputMode="decimal"
                    placeholder="36.7500"
                    value={sellRate}
                    onChange={(event) => setSellRate(event.target.value)}
                    required
                  />
                </label>
              </div>
              <p className="field-hint">Máximo 4 decimales. La tasa quedará auditada con tu usuario.</p>
              <div className="modal-actions">
                <button type="submit" className="btn btn-primary" disabled={rateBusy}>
                  {rateBusy ? 'Guardando…' : 'Guardar tasa'}
                </button>
              </div>
            </form>
          </section>

          <section className="panel accounting-table-panel">
            <header className="panel-header">
              <div>
                <p className="eyebrow">Historial</p>
                <h2>Últimas tasas</h2>
                <p className="muted">Hasta 60 registros ordenados por fecha descendente.</p>
              </div>
            </header>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Oficial</th>
                    <th>Compra</th>
                    <th>Venta</th>
                    <th>Fuente</th>
                    <th>Registrada</th>
                  </tr>
                </thead>
                <tbody>
                  {rates.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="empty-cell">
                        Sin tasas registradas.
                      </td>
                    </tr>
                  ) : (
                    rates.map((rate) => (
                      <tr key={rate.id}>
                        <td>{formatDate(rate.rateDate)}</td>
                        <td className="tabular">{rate.officialRate}</td>
                        <td className="tabular">{rate.buyRate}</td>
                        <td className="tabular">{rate.sellRate}</td>
                        <td>{rate.source}</td>
                        <td>{formatDateTime(rate.createdAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'entries' && (
        <section className="panel">
          <header className="panel-header">
            <div>
              <p className="eyebrow">Sucursal {branchName}</p>
              <h2>Asientos contables</h2>
              <p className="muted">Asientos inmutables: para corregir se genera un contra-asiento de reversión.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadEntries(entriesPage)}>
              <Icon name="refresh" size={16} />
              Actualizar
            </button>
          </header>
          {entriesError && (
            <p className="alert alert-error" role="alert">
              <Icon name="alert" size={16} />
              {entriesError}
            </p>
          )}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Asiento</th>
                  <th>Fecha</th>
                  <th>Descripción</th>
                  <th>Origen</th>
                  <th>Estado</th>
                  <th className="text-right">Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {entriesLoading ? (
                  <tr>
                    <td colSpan={7} className="empty-cell">
                      Cargando asientos…
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty-cell">
                      No hay asientos en esta sucursal.
                    </td>
                  </tr>
                ) : (
                  entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="mono-text">{entry.entryNumber}</td>
                      <td>{formatDate(entry.entryDate)}</td>
                      <td>{entry.description}</td>
                      <td>{entry.sourceModule}</td>
                      <td>
                        <span className={`badge badge-${journalStatusTone(entry.status)}`}>
                          {journalStatusLabel(entry.status)}
                        </span>
                      </td>
                      <td className="tabular text-right">{formatMoney(entryTotal(entry), 'NIO')}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void openDetail(entry.id)}
                        >
                          Ver
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {entriesPagination.pages > 1 && (
            <footer className="table-pagination">
              <span className="muted">
                Página {entriesPagination.page} de {entriesPagination.pages} · {entriesPagination.total} asientos
              </span>
              <div className="pagination-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={entriesPage <= 1}
                  onClick={() => {
                    const next = entriesPage - 1;
                    setEntriesPage(next);
                    void loadEntries(next);
                  }}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={entriesPage >= entriesPagination.pages}
                  onClick={() => {
                    const next = entriesPage + 1;
                    setEntriesPage(next);
                    void loadEntries(next);
                  }}
                >
                  Siguiente
                </button>
              </div>
            </footer>
          )}
        </section>
      )}

      {tab === 'accounts' && (
        <section className="panel">
          <header className="panel-header">
            <div>
              <p className="eyebrow">NIIF</p>
              <h2>Catálogo de cuentas</h2>
              <p className="muted">{accounts.length} cuentas ordenadas por código.</p>
            </div>
          </header>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Nombre</th>
                  <th>Tipo</th>
                  <th>Movimiento</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.id}>
                    <td className="mono-text">{account.code}</td>
                    <td>{account.name}</td>
                    <td>{accountTypeLabel(account.type)}</td>
                    <td>{account.isPostable ? 'Permitido' : 'Agrupador'}</td>
                    <td>
                      <span className={`badge ${account.isActive ? 'badge-success' : 'badge-neutral'}`}>
                        {account.isActive ? 'Activa' : 'Inactiva'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {createOpen && (
        <JournalEntryModal
          key={branchId}
          token={token}
          branchId={branchId}
          accounts={postableAccounts}
          onUnauthorized={onUnauthorized}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            if (branchRef.current !== branchId) return;
            setCreateOpen(false);
            setNotice(`Asiento ${created.entryNumber} creado correctamente.`);
            setEntriesPage(1);
            void loadEntries(1);
          }}
        />
      )}

      {detailLoading && <div className="loading-block">Cargando asiento…</div>}

      {detail && (
        <Modal
          title={`Asiento ${detail.entryNumber}`}
          subtitle={`${formatDate(detail.entryDate)} · ${detail.description}`}
          size="lg"
          onClose={() => {
            setDetail(null);
            setReverseMode(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDetail(null);
                  setReverseMode(false);
                }}
              >
                Cerrar
              </button>
              {detail.status === 'POSTED' && !reverseMode && (
                <button type="button" className="btn btn-danger" onClick={() => setReverseMode(true)}>
                  Reversar asiento
                </button>
              )}
            </>
          }
        >
          {entriesError && (
            <p className="alert alert-error" role="alert">
              {entriesError}
            </p>
          )}
          <div className="entry-meta">
            <span>
              <strong>Estado:</strong>{' '}
              <span className={`badge badge-${journalStatusTone(detail.status)}`}>
                {journalStatusLabel(detail.status)}
              </span>
            </span>
            <span>
              <strong>Período:</strong> {detail.periodCode}
            </span>
            <span>
              <strong>Origen:</strong> {detail.sourceModule}
            </span>
            <span>
              <strong>Creado:</strong> {formatDateTime(detail.createdAt)}
            </span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th>Detalle</th>
                  <th className="text-right">Débito</th>
                  <th className="text-right">Crédito</th>
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.id}>
                    <td>
                      <span className="mono-text">{line.accountCode}</span> · {line.accountName}
                    </td>
                    <td>{line.memo || '—'}</td>
                    <td className="tabular text-right">{formatMoney(line.debitBase, 'NIO')}</td>
                    <td className="tabular text-right">{formatMoney(line.creditBase, 'NIO')}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={2}>Totales</th>
                  <th className="tabular text-right">{formatMoney(sumSide(detail.lines, 'debitBase'), 'NIO')}</th>
                  <th className="tabular text-right">{formatMoney(sumSide(detail.lines, 'creditBase'), 'NIO')}</th>
                </tr>
              </tfoot>
            </table>
          </div>
          {reverseMode && (
            <div className="reverse-panel">
              <h3>Confirmar reversión</h3>
              <p className="muted">
                Se creará un contra-asiento con débitos y créditos invertidos. El asiento original quedará marcado
                como reversado y no se podrá modificar.
              </p>
              <label className="field">
                <span>Fecha del contra-asiento</span>
                <input
                  type="date"
                  value={reverseDate}
                  onChange={(event) => setReverseDate(event.target.value)}
                  required
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setReverseMode(false)}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={reverseBusy || !reverseDate}
                  onClick={() => void handleReverse()}
                >
                  {reverseBusy ? 'Reversando…' : 'Confirmar reversión'}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

interface JournalEntryModalProps {
  token: string;
  branchId: string;
  accounts: Account[];
  onUnauthorized: () => void;
  onClose: () => void;
  onCreated: (entry: JournalEntry) => void;
}

function JournalEntryModal({
  token,
  branchId,
  accounts,
  onUnauthorized,
  onClose,
  onCreated,
}: JournalEntryModalProps) {
  const [entryDate, setEntryDate] = useState(nicaraguaTodayDateOnly());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyDraftLine(), emptyDraftLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const totals = useMemo(() => {
    const debit = lines.reduce((sum, line) => {
      const value = Number(line.debit);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
    const credit = lines.reduce((sum, line) => {
      const value = Number(line.credit);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
    return { debit, credit, difference: debit - credit };
  }, [lines]);

  const balanced = totals.debit > 0 && Math.abs(totals.difference) < 0.005;

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function removeLine(key: string) {
    setLines((current) => (current.length <= 2 ? current : current.filter((line) => line.key !== key)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!entryDate || description.trim().length < 1) {
      setError(ERROR_MESSAGES.VALIDATION_ERROR);
      return;
    }
    const built: JournalLineInput[] = [];
    for (const [index, line] of lines.entries()) {
      const debit = line.debit.trim();
      const credit = line.credit.trim();
      if (!line.accountCode) {
        setError(`Línea ${index + 1}: selecciona una cuenta contable.`);
        return;
      }
      const debitFilled = debit.length > 0;
      const creditFilled = credit.length > 0;
      if (debitFilled === creditFilled) {
        setError(`Línea ${index + 1}: ingresa solo débito o solo crédito.`);
        return;
      }
      if (debitFilled && (!MONEY_PATTERN.test(debit) || Number(debit) <= 0)) {
        setError(`Línea ${index + 1}: el débito debe ser mayor que cero con hasta 2 decimales.`);
        return;
      }
      if (creditFilled && (!MONEY_PATTERN.test(credit) || Number(credit) <= 0)) {
        setError(`Línea ${index + 1}: el crédito debe ser mayor que cero con hasta 2 decimales.`);
        return;
      }
      built.push({
        accountCode: line.accountCode,
        ...(debitFilled ? { debitBase: Number(debit).toFixed(2) } : {}),
        ...(creditFilled ? { creditBase: Number(credit).toFixed(2) } : {}),
        memo: line.memo.trim() || null,
      });
    }
    if (!balanced) {
      setError(ERROR_MESSAGES.UNBALANCED_ENTRY);
      return;
    }
    setBusy(true);
    try {
      const input: JournalEntryInput = {
        entryDate,
        branchId,
        description: description.trim(),
        lines: built,
      };
      const response = await api.createJournalEntry(token, input);
      onCreated(response.journalEntry);
    } catch (err) {
      if (handleAuthError(err, onUnauthorized)) return;
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo crear el asiento.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Nuevo asiento manual"
      subtitle="Partida doble: débitos y créditos deben cuadrar al centavo."
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="journal-entry-form" className="btn btn-primary" disabled={busy || !balanced}>
            {busy ? 'Contabilizando…' : 'Contabilizar asiento'}
          </button>
        </>
      }
    >
      <form id="journal-entry-form" className="form-stack" onSubmit={(event) => void handleSubmit(event)}>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-grid">
          <label className="field">
            <span>Fecha contable</span>
            <input type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} required />
          </label>
          <label className="field field-wide">
            <span>Descripción</span>
            <input
              type="text"
              value={description}
              maxLength={300}
              placeholder="Ej. Depósito bancario, ajuste contable, gasto…"
              onChange={(event) => setDescription(event.target.value)}
              required
            />
          </label>
        </div>

        <div className="journal-lines">
          {lines.map((line, index) => (
            <div className="journal-line-row" key={line.key}>
              <label className="field">
                <span>Cuenta {index + 1}</span>
                <select
                  value={line.accountCode}
                  onChange={(event) => updateLine(line.key, { accountCode: event.target.value })}
                  required
                >
                  <option value="">Seleccionar cuenta…</option>
                  {accounts.map((account) => (
                    <option key={account.code} value={account.code}>
                      {account.code} · {account.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Débito</span>
                <input
                  className="mono-input"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={line.debit}
                  onChange={(event) => updateLine(line.key, { debit: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Crédito</span>
                <input
                  className="mono-input"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={line.credit}
                  onChange={(event) => updateLine(line.key, { credit: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Detalle</span>
                <input
                  type="text"
                  value={line.memo}
                  maxLength={200}
                  onChange={(event) => updateLine(line.key, { memo: event.target.value })}
                />
              </label>
              <button
                type="button"
                className="icon-button journal-remove"
                aria-label={`Eliminar línea ${index + 1}`}
                disabled={lines.length <= 2}
                onClick={() => removeLine(line.key)}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setLines((current) => [...current, emptyDraftLine()])}
        >
          <Icon name="plus" size={16} />
          Agregar línea
        </button>

        <div className="journal-totals">
          <span>
            Débitos: <strong className="tabular">{formatMoney(totals.debit, 'NIO')}</strong>
          </span>
          <span>
            Créditos: <strong className="tabular">{formatMoney(totals.credit, 'NIO')}</strong>
          </span>
          <span className={balanced ? 'text-success' : 'text-danger'}>
            Diferencia: <strong className="tabular">{formatMoney(totals.difference, 'NIO')}</strong>
          </span>
        </div>
      </form>
    </Modal>
  );
}
