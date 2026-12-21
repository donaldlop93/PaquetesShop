import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type Employee,
  type PayrollRun,
  type PayrollRunItem,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import {
  describeError,
  formatDate,
  formatMoney,
  nicaraguaTodayDateOnly,
} from '../lib/format';

export const PAYROLL_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  BRANCH_INACTIVE: 'La sucursal no está activa.',
  PAYROLL_RUN_ALREADY_EXISTS: 'Ya existe una planilla emitida para este período y sucursal.',
  PAYROLL_NO_EMPLOYEES: 'No hay empleados activos para emitir planilla en este período.',
  PAYROLL_EMPLOYEE_INVALID: 'Uno de los empleados seleccionados no es válido o está repetido.',
  PAYROLL_DEDUCTIONS_EXCEED_NET: 'Las deducciones superan el neto de uno o más empleados.',
  PAYROLL_CONFIG_MISSING: 'No hay configuración de nómina activa vigente.',
  PAYROLL_RUN_NOT_FOUND: 'La planilla ya no existe.',
  ACCOUNTING_PERIOD_CLOSED: 'El período contable está cerrado.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const periodPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

interface AdjustmentRow {
  key: string;
  employeeId: string;
  amount: string;
}

function newRow(): AdjustmentRow {
  return { key: crypto.randomUUID(), employeeId: '', amount: '' };
}

function rowsToAdjustments(rows: AdjustmentRow[]): { employeeId: string; amountNio: string }[] {
  return rows.map((row) => ({ employeeId: row.employeeId, amountNio: row.amount.trim() }));
}

function rowsAreComplete(rows: AdjustmentRow[]): boolean {
  return rows.every(
    (row) => row.employeeId && moneyPattern.test(row.amount.trim()) && Number(row.amount) > 0,
  );
}

export function PayrollPanel({
  token,
  branchId,
  branchName,
  onUnauthorized,
  onError,
  onNotice,
}: {
  token: string;
  branchId: string;
  branchName: string;
  onUnauthorized: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [emitOpen, setEmitOpen] = useState(false);
  const [detail, setDetail] = useState<PayrollRun | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listPayrollRuns(token, { branchId });
      setRuns(result);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onError(describeError(err, PAYROLL_ERROR_MESSAGES, 'No se pudo cargar la planilla.'));
    } finally {
      setLoading(false);
    }
  }, [token, branchId, onUnauthorized, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="panel">
      <div className="toolbar">
        <div>
          <h2>Planilla mensual</h2>
          <p className="muted">Emisión por período con cálculo MITRAB, asiento contable PAYROLL y boletas internas.</p>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>
            <Icon name="refresh" size={17} />
            Actualizar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setEmitOpen(true)}>
            <Icon name="plus" size={17} />
            Emitir planilla
          </button>
        </div>
      </div>

      {loading ? (
        <div className="loading-block">Cargando planillas…</div>
      ) : runs.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><Icon name="receipt" size={28} /></span>
          <h3>Sin planillas emitidas</h3>
          <p>Emite la planilla mensual de {branchName} para generar el asiento contable y las boletas.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Período</th>
                <th>Sucursal</th>
                <th>Bruto</th>
                <th>Neto</th>
                <th>INSS laboral</th>
                <th>IR</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td>
                    <strong>{run.periodCode}</strong>
                    <span className="cell-sub">{formatDate(run.startDate)} — {formatDate(run.endDate)}</span>
                  </td>
                  <td>{branchName}</td>
                  <td className="tabular">{formatMoney(run.totalGrossNio, 'NIO')}</td>
                  <td className="tabular"><strong>{formatMoney(run.totalNetNio, 'NIO')}</strong></td>
                  <td className="tabular">{formatMoney(run.totalInssEmpNio, 'NIO')}</td>
                  <td className="tabular">{formatMoney(run.totalIrNio, 'NIO')}</td>
                  <td className="cell-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetail(run)}>
                      Ver
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {emitOpen && (
        <EmitPayrollModal
          token={token}
          branchId={branchId}
          onClose={() => setEmitOpen(false)}
          onCreated={(run) => {
            setEmitOpen(false);
            onNotice(`Planilla ${run.periodCode} emitida y contabilizada correctamente.`);
            void load();
            setDetail(run);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {detail && (
        <PayrollDetailModal
          token={token}
          run={detail}
          onClose={() => setDetail(null)}
          onUnauthorized={onUnauthorized}
        />
      )}
    </section>
  );
}

function EmitPayrollModal({
  token,
  branchId,
  onClose,
  onCreated,
  onUnauthorized,
}: {
  token: string;
  branchId: string;
  onClose: () => void;
  onCreated: (run: PayrollRun) => void;
  onUnauthorized: () => void;
}) {
  const [periodCode, setPeriodCode] = useState(nicaraguaTodayDateOnly().slice(0, 7));
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [commissions, setCommissions] = useState<AdjustmentRow[]>([]);
  const [deductions, setDeductions] = useState<AdjustmentRow[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listEmployees(token, branchId)
      .then((result) => {
        if (!cancelled) setEmployees(result.employees);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onUnauthorized();
        else setError(describeError(err, PAYROLL_ERROR_MESSAGES, 'No se pudieron cargar los empleados.'));
      })
      .finally(() => {
        if (!cancelled) setLoadingEmployees(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, branchId, onUnauthorized]);

  function addRow(target: 'commissions' | 'deductions') {
    if (target === 'commissions') setCommissions((prev) => [...prev, newRow()]);
    else setDeductions((prev) => [...prev, newRow()]);
  }

  function updateRow(target: 'commissions' | 'deductions', key: string, patch: Partial<AdjustmentRow>) {
    const apply = (rows: AdjustmentRow[]) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row));
    if (target === 'commissions') setCommissions(apply);
    else setDeductions(apply);
  }

  function removeRow(target: 'commissions' | 'deductions', key: string) {
    const filter = (rows: AdjustmentRow[]) => rows.filter((row) => row.key !== key);
    if (target === 'commissions') setCommissions(filter);
    else setDeductions(filter);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!periodPattern.test(periodCode)) {
      setError('Selecciona un período válido.');
      return;
    }
    if (!rowsAreComplete(commissions) || !rowsAreComplete(deductions)) {
      setError('Completa cada fila con un empleado y un monto mayor que cero.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.createPayrollRun(token, {
        branchId,
        periodCode,
        commissions: rowsToAdjustments(commissions),
        otherDeductions: rowsToAdjustments(deductions),
      });
      onCreated(result.run);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, PAYROLL_ERROR_MESSAGES, 'No se pudo emitir la planilla.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Emitir planilla"
      subtitle="Calcula sueldos, INSS, INATEC e IR con la configuración vigente y contabiliza el asiento."
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="emit-payroll-form" className="btn btn-primary" disabled={submitting || loadingEmployees}>
            {submitting ? 'Emitiendo…' : 'Emitir'}
          </button>
        </>
      }
    >
      <form id="emit-payroll-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="payroll-period">Período</label>
          <input id="payroll-period" type="month" value={periodCode} onChange={(event) => setPeriodCode(event.target.value)} required />
        </div>
        {loadingEmployees ? (
          <div className="loading-block">Cargando empleados…</div>
        ) : employees.length === 0 ? (
          <p className="alert alert-warning">No hay empleados en esta sucursal para emitir planilla.</p>
        ) : (
          <>
            <div className="field">
              <label>Comisiones (opcional)</label>
              <AdjustmentRows
                rows={commissions}
                employees={employees}
                label="Comisión"
                onAdd={() => addRow('commissions')}
                onChange={(key, patch) => updateRow('commissions', key, patch)}
                onRemove={(key) => removeRow('commissions', key)}
              />
            </div>
            <div className="field">
              <label>Otras deducciones (opcional)</label>
              <AdjustmentRows
                rows={deductions}
                employees={employees}
                label="Deducción"
                onAdd={() => addRow('deductions')}
                onChange={(key, patch) => updateRow('deductions', key, patch)}
                onRemove={(key) => removeRow('deductions', key)}
              />
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

function AdjustmentRows({
  rows,
  employees,
  label,
  onAdd,
  onChange,
  onRemove,
}: {
  rows: AdjustmentRow[];
  employees: Employee[];
  label: string;
  onAdd: () => void;
  onChange: (key: string, patch: Partial<AdjustmentRow>) => void;
  onRemove: (key: string) => void;
}) {
  const taken = new Set(rows.filter((row) => row.employeeId).map((row) => row.employeeId));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map((row) => (
        <div key={row.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
          <select
            aria-label={`${label} · empleado`}
            value={row.employeeId}
            onChange={(event) => onChange(row.key, { employeeId: event.target.value })}
          >
            <option value="">Selecciona empleado</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id} disabled={taken.has(employee.id) && employee.id !== row.employeeId}>
                {employee.fullName}
              </option>
            ))}
          </select>
          <input
            inputMode="decimal"
            aria-label={`${label} · monto (NIO)`}
            placeholder="0.00"
            value={row.amount}
            onChange={(event) => onChange(row.key, { amount: event.target.value })}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onRemove(row.key)} aria-label={`Quitar ${label}`}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onAdd}>
          <Icon name="plus" size={14} />
          Agregar {label.toLowerCase()}
        </button>
      </div>
    </div>
  );
}

function PayrollDetailModal({
  token,
  run,
  onClose,
  onUnauthorized,
}: {
  token: string;
  run: PayrollRun;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(item: PayrollRunItem) {
    setError(null);
    setDownloading(item.id);
    try {
      const blob = await api.downloadPayrollPayslip(token, run.id, item.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `boleta-${run.periodCode}-${item.employeeName}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, PAYROLL_ERROR_MESSAGES, 'No se pudo descargar la boleta.'));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <Modal
      title={`Planilla ${run.periodCode}`}
      subtitle={`${formatDate(run.startDate)} — ${formatDate(run.endDate)}`}
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cerrar</button>
      }
    >
      {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
      <div className="summary-grid">
        <div className="panel">
          <h3>Bruto</h3>
          <p className="tabular"><strong>{formatMoney(run.totalGrossNio, 'NIO')}</strong></p>
        </div>
        <div className="panel">
          <h3>Neto a pagar</h3>
          <p className="tabular"><strong>{formatMoney(run.totalNetNio, 'NIO')}</strong></p>
        </div>
        <div className="panel">
          <h3>INSS</h3>
          <p className="tabular">Laboral: {formatMoney(run.totalInssEmpNio, 'NIO')}</p>
          <p className="muted">Patronal: {formatMoney(run.totalInssPatNio, 'NIO')}</p>
        </div>
        <div className="panel">
          <h3>INATEC e IR</h3>
          <p className="tabular">INATEC: {formatMoney(run.totalInatecNio, 'NIO')}</p>
          <p className="muted">IR: {formatMoney(run.totalIrNio, 'NIO')}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Empleado</th>
              <th>Base</th>
              <th>Comisiones</th>
              <th>Bruto</th>
              <th>INSS</th>
              <th>IR</th>
              <th>Otras deducc.</th>
              <th>CxC</th>
              <th>Neto</th>
              <th aria-label="Boleta" />
            </tr>
          </thead>
          <tbody>
            {run.items.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.employeeName}</strong></td>
                <td className="tabular">{formatMoney(item.baseSalaryNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.commissionsNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.grossIncomeNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.inssEmployeeNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.irTaxNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.otherDeductionsNio, 'NIO')}</td>
                <td className="tabular">{formatMoney(item.employeeReceivableDeductionNio, 'NIO')}</td>
                <td className="tabular"><strong>{formatMoney(item.netPayNio, 'NIO')}</strong></td>
                <td className="cell-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void download(item)}
                    disabled={downloading === item.id}
                  >
                    <Icon name="download" size={15} />
                    {downloading === item.id ? 'Descargando…' : 'Boleta'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
