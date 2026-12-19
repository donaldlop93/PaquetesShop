import { useCallback, useEffect, useState } from 'react';
import {
  api,
  ApiError,
  type ApAgingReport,
  type ArAgingReport,
  type BalanceSheetReport,
  type CashierDashboardReport,
  type ExecutiveDashboardReport,
  type IncomeStatementReport,
  type TrialBalanceReport,
} from '../api';
import { Icon } from '../components/Icon';
import { describeError, formatDate, formatMoney, nicaraguaTodayDateOnly } from '../lib/format';

type Tab = 'summary' | 'income' | 'balance' | 'trial' | 'aging' | 'cashier';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite ver este reporte.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  INVALID_DATE: 'La fecha no es válida.',
  VALIDATION_ERROR: 'Revisa los filtros del reporte.',
};

export function ReportsView({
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
  const isCashierOnly = role === 'CAJERO';
  const [tab, setTab] = useState<Tab>(isCashierOnly ? 'cashier' : 'summary');
  const [today] = useState(() => nicaraguaTodayDateOnly());
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = { branchId, from, to, asOf: to };
      if (tab === 'summary') setData(await api.getExecutiveDashboard(token, query));
      else if (tab === 'income') setData(await api.getIncomeStatement(token, query));
      else if (tab === 'balance') setData(await api.getBalanceSheet(token, query));
      else if (tab === 'trial') setData(await api.getTrialBalance(token, query));
      else if (tab === 'aging') {
        const [ar, ap] = await Promise.all([api.getArAging(token, query), api.getApAging(token, query)]);
        setData({ ar: ar.report, ap: ap.report });
      } else setData(await api.getCashierDashboard(token, { branchId }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar el reporte.'));
    } finally {
      setLoading(false);
    }
  }, [tab, branchId, from, to, token, onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const executive = data as { report: ExecutiveDashboardReport } | null;
  const income = data as { report: IncomeStatementReport } | null;
  const balance = data as { report: BalanceSheetReport } | null;
  const trial = data as { report: TrialBalanceReport } | null;
  const aging = data as { ar: ArAgingReport; ap: ApAgingReport } | null;
  const cashier = data as { report: CashierDashboardReport } | null;

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Gerencia y contabilidad</p>
          <h1>Reportes gerenciales</h1>
          <p className="muted">Estados financieros, antigüedad de saldos y panel operativo de {branchName}.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <Icon name="refresh" size={17} />
          Actualizar
        </button>
      </header>

      <div className="panel toolbar">
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="report-from">Desde</label>
            <input id="report-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="report-to">Hasta / corte</label>
            <input id="report-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
      </div>

      <div className="tab-bar" role="tablist" aria-label="Reportes">
        {!isCashierOnly && (
          <>
            <button type="button" role="tab" aria-selected={tab === 'summary'} className={`tab-button ${tab === 'summary' ? 'active' : ''}`} onClick={() => setTab('summary')}>Resumen ejecutivo</button>
            <button type="button" role="tab" aria-selected={tab === 'income'} className={`tab-button ${tab === 'income' ? 'active' : ''}`} onClick={() => setTab('income')}>Estado de resultados</button>
            <button type="button" role="tab" aria-selected={tab === 'balance'} className={`tab-button ${tab === 'balance' ? 'active' : ''}`} onClick={() => setTab('balance')}>Balance general</button>
            <button type="button" role="tab" aria-selected={tab === 'trial'} className={`tab-button ${tab === 'trial' ? 'active' : ''}`} onClick={() => setTab('trial')}>Balanza</button>
            <button type="button" role="tab" aria-selected={tab === 'aging'} className={`tab-button ${tab === 'aging' ? 'active' : ''}`} onClick={() => setTab('aging')}>CxC / CxP</button>
          </>
        )}
        <button type="button" role="tab" aria-selected={tab === 'cashier'} className={`tab-button ${tab === 'cashier' ? 'active' : ''}`} onClick={() => setTab('cashier')}>Panel cajero</button>
      </div>

      {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
      {loading && <div className="loading-block">Cargando reporte…</div>}

      {!loading && tab === 'summary' && executive && (
        <section className="view-stack">
          <div className="summary-grid">
            <Metric label="Ingresos brutos" value={formatMoney(executive.report.kpis.revenueNio, 'NIO')} />
            <Metric label="Gastos" value={formatMoney(executive.report.kpis.expensesNio, 'NIO')} />
            <Metric label="Ganancia neta" value={formatMoney(executive.report.kpis.netNio, 'NIO')} />
            <Metric label="Margen" value={`${executive.report.kpis.marginPct}%`} />
            <Metric label="Flujo de caja neto" value={formatMoney(executive.report.kpis.cashFlowNio, 'NIO')} />
          </div>
          <section className="panel">
            <h2>Volumen por modalidad</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Modalidad</th><th>Guías</th><th>Facturado NIO</th><th>Cobrado NIO</th></tr></thead>
                <tbody>
                  {executive.report.byModality.map((row) => (
                    <tr key={row.modality}>
                      <td><strong>{row.modality}</strong></td>
                      <td className="tabular">{row.count}</td>
                      <td className="tabular">{formatMoney(row.totalBaseNio, 'NIO')}</td>
                      <td className="tabular">{formatMoney(row.paidBaseNio, 'NIO')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">Mandados generales: {executive.report.errands.count} · tarifas {formatMoney(executive.report.errands.serviceFeesNio, 'NIO')}</p>
          </section>
        </section>
      )}

      {!loading && tab === 'income' && income && (
        <section className="panel">
          <div className="summary-grid">
            <Metric label="Ingresos" value={formatMoney(income.report.totals.revenueNio, 'NIO')} />
            <Metric label="Gastos" value={formatMoney(income.report.totals.expenseNio, 'NIO')} />
            <Metric label="Resultado neto" value={formatMoney(income.report.totals.netNio, 'NIO')} />
            <Metric label="Margen" value={`${income.report.totals.marginPct}%`} />
          </div>
          <AccountTable title="Ingresos" rows={income.report.revenue} />
          <AccountTable title="Gastos" rows={income.report.expenses} />
        </section>
      )}

      {!loading && tab === 'balance' && balance && (
        <section className="panel">
          <div className="summary-grid">
            <Metric label="Activos" value={formatMoney(balance.report.totals.assetsNio, 'NIO')} />
            <Metric label="Pasivos" value={formatMoney(balance.report.totals.liabilitiesNio, 'NIO')} />
            <Metric label="Patrimonio" value={formatMoney(balance.report.totals.equityNio, 'NIO')} />
            <Metric label="Resultado del período" value={formatMoney(balance.report.totals.resultNio, 'NIO')} />
            <Metric label="Pasivo + patrimonio" value={formatMoney(balance.report.totals.liabilitiesAndEquityNio, 'NIO')} />
          </div>
          <p className={`alert ${balance.report.totals.balanced ? 'alert-success' : 'alert-warning'}`}>
            {balance.report.totals.balanced ? 'Balance cuadrado.' : 'Balance descuadrado: revisar asientos.'}
          </p>
          <AccountTable title="Activos" rows={balance.report.assets} />
          <AccountTable title="Pasivos" rows={balance.report.liabilities} />
          <AccountTable title="Patrimonio" rows={balance.report.equity} />
        </section>
      )}

      {!loading && tab === 'trial' && trial && (
        <section className="panel">
          <div className="summary-grid">
            <Metric label="Total débitos" value={formatMoney(trial.report.totals.debit, 'NIO')} />
            <Metric label="Total créditos" value={formatMoney(trial.report.totals.credit, 'NIO')} />
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Cuenta</th><th>Nombre</th><th>Débito</th><th>Crédito</th><th>Saldo</th></tr></thead>
              <tbody>
                {trial.report.rows.map((row) => (
                  <tr key={row.code}>
                    <td>{row.code}</td><td>{row.name}</td>
                    <td className="tabular">{formatMoney(row.debit, 'NIO')}</td>
                    <td className="tabular">{formatMoney(row.credit, 'NIO')}</td>
                    <td className="tabular">{formatMoney(row.balance, 'NIO')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && tab === 'aging' && aging && (
        <section className="view-stack">
          <AgingTable title="Cuentas por cobrar (CxC)" report={aging.ar} kind="ar" />
          <AgingTable title="Cuentas por pagar (CxP)" report={aging.ap} kind="ap" />
        </section>
      )}

      {!loading && tab === 'cashier' && cashier && (
        <section className="view-stack">
          <div className="summary-grid">
            <Metric label="Bodega Jinotega" value={`${cashier.report.jinotega.total} guías`} hint={`AIR ${cashier.report.jinotega.air} · MAR ${cashier.report.jinotega.mar} · NAC ${cashier.report.jinotega.national} · >7 días ${cashier.report.jinotega.over7Days}`} />
            <Metric label="En tránsito / destino" value={`${cashier.report.enTransito} guías`} />
            <Metric label="En ruta" value={`${cashier.report.enRuta.count} guías`} hint={`Por recaudar ${formatMoney(cashier.report.enRuta.pendingCollectionNio, 'NIO')}`} />
            <Metric label="Entregadas hoy" value={`${cashier.report.deliveredToday}`} />
            <Metric label="Mandados activos" value={`${cashier.report.activeErrands}`} />
            <Metric label="Gaveta efectivo" value={cashier.report.openCashSession.open ? formatMoney(cashier.report.openCashSession.expectedCashNio, 'NIO') : 'Sin sesión abierta'} hint={cashier.report.openCashSession.open ? `Dólares ${formatMoney(cashier.report.openCashSession.expectedCashUsd, 'USD')}` : undefined} />
          </div>
        </section>
      )}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="panel">
      <p className="eyebrow">{label}</p>
      <p className="tabular" style={{ fontSize: 20, fontWeight: 700 }}>{value}</p>
      {hint && <p className="muted">{hint}</p>}
    </div>
  );
}

function AccountTable({ title, rows }: { title: string; rows: Array<{ code: string; name: string; balance: string; type: string; debit: string; credit: string }> }) {
  return (
    <div className="panel">
      <h3>{title}</h3>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Cuenta</th><th>Nombre</th><th>Saldo</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code}>
                <td>{row.code}</td>
                <td>{row.name}</td>
                <td className="tabular">{formatMoney(row.balance, 'NIO')}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={3} className="muted">Sin movimientos.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AgingTable({ title, report, kind }: { title: string; report: ArAgingReport | ApAgingReport; kind: 'ar' | 'ap' }) {
  const rows = report.rows as unknown as Array<Record<string, string | number | null>>;
  return (
    <section className="panel">
      <h2>{title} al {formatDate(report.asOf)}</h2>
      <div className="summary-grid">
        <Metric label="Corriente" value={formatMoney(report.totals.CURRENT, 'NIO')} />
        <Metric label="1 a 30 días" value={formatMoney(report.totals.DAYS_1_30, 'NIO')} />
        <Metric label="31 a 60 días" value={formatMoney(report.totals.DAYS_31_60, 'NIO')} />
        <Metric label="61 a 90 días" value={formatMoney(report.totals.DAYS_61_90, 'NIO')} />
        <Metric label="Más de 90 días" value={formatMoney(report.totals.DAYS_OVER_90, 'NIO')} />
        <Metric label="Total" value={formatMoney(report.totals.total, 'NIO')} />
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{kind === 'ar' ? 'Cliente' : 'Proveedor'}</th>
              <th>{kind === 'ar' ? 'Guía' : 'Factura'}</th>
              <th>Vencimiento</th>
              <th>Días vencidos</th>
              <th>Saldo NIO</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={String(row.id)}>
                <td>{kind === 'ar' ? `${row.customerName ?? ''} (${row.customerCode ?? ''})` : String(row.supplierName ?? '')}</td>
                <td>{kind === 'ar' ? String(row.shipmentTrackingCode ?? '—') : String(row.invoiceNumber ?? '')}</td>
                <td>{row.dueDate ? formatDate(String(row.dueDate)) : 'Sin fecha'}</td>
                <td className="tabular">{row.daysOverdue}</td>
                <td className="tabular">{formatMoney(String(row.balanceNio ?? '0.00'), 'NIO')}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="muted">Sin saldos pendientes.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
