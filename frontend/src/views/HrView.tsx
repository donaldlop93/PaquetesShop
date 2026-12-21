import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type AttendanceRecord,
  type AttendanceType,
  type BenefitsPreview,
  type Employee,
  type LeaveRequest,
  type LeaveType,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { describeError, formatDate, formatDateTime, formatMoney, nicaraguaTodayDateOnly } from '../lib/format';
import {
  createIndexedDbAttendanceStore,
  enqueuePendingAttendance,
  syncPendingAttendance,
  type AttendanceOfflineStore,
  type PendingAttendance,
} from '../lib/attendance-offline';
import { PayrollPanel } from './PayrollPanel';

type Tab = 'attendance' | 'leave' | 'employees' | 'benefits' | 'payroll';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  EMPLOYEE_PROFILE_REQUIRED: 'Tu usuario no tiene ficha de empleado. Un administrador debe crearla.',
  EMPLOYEE_NOT_FOUND: 'El empleado ya no existe.',
  EMPLOYEE_CONFLICT: 'El usuario o número de cédula ya tiene ficha de empleado.',
  USER_NOT_FOUND: 'El usuario seleccionado ya no existe.',
  BRANCH_INACTIVE: 'La sucursal no está activa.',
  INVALID_DATE: 'La fecha no es válida.',
  INVALID_BIRTH_DATE: 'La fecha de nacimiento debe ser anterior a la fecha de ingreso y a hoy.',
  INVALID_PHONE: 'Ingresa un teléfono válido de Nicaragua (8 dígitos).',
  EMERGENCY_CONTACT_INCOMPLETE: 'Si registras contacto de emergencia, indica nombre y teléfono.',
  INVALID_DATE_RANGE: 'La fecha final debe ser igual o posterior a la inicial.',
  LEAVE_DATE_OVERLAP: 'Ya existe una solicitud de permiso pendiente o aprobada en esas fechas.',
  INVALID_SALARY: 'El salario debe ser mayor que cero.',
  INSUFFICIENT_VACATION_BALANCE: 'No hay saldo de vacaciones suficiente para esas fechas.',
  LEAVE_REQUEST_ALREADY_RESOLVED: 'La solicitud ya fue aprobada o rechazada.',
  LEAVE_REQUEST_NOT_FOUND: 'La solicitud ya no existe.',
  PAYROLL_CONFIG_MISSING: 'No hay configuración de nómina activa.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
  SYNC_FAILED: 'No se pudieron sincronizar las marcas pendientes; se reintentará al recuperar conexión.',
};

const ATTENDANCE_LABELS: Record<string, string> = {
  CHECK_IN: 'Entrada',
  LUNCH_OUT: 'Salida a almuerzo',
  LUNCH_IN: 'Regreso de almuerzo',
  CHECK_OUT: 'Salida',
};

const LEAVE_LABELS: Record<string, string> = {
  VACATION: 'Vacaciones',
  SICK: 'Enfermedad',
  UNPAID: 'Permiso sin goce de salario',
  MATERNITY: 'Maternidad',
};

const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendiente',
  APPROVED: 'Aprobada',
  REJECTED: 'Rechazada',
};

export function HrView({
  token,
  role,
  branchId,
  branchName,
  currentEmployeeId,
  onUnauthorized,
}: {
  token: string;
  role: string;
  branchId: string;
  branchName: string;
  currentEmployeeId: string | null;
  onUnauthorized: () => void;
}) {
  const [tab, setTab] = useState<Tab>('attendance');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [preview, setPreview] = useState<BenefitsPreview | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [punchModal, setPunchModal] = useState(false);
  const [leaveModal, setLeaveModal] = useState(false);
  const [employeeModal, setEmployeeModal] = useState<Employee | 'new' | null>(null);
  const [correctRecord, setCorrectRecord] = useState<AttendanceRecord | null>(null);
  const [offlineStore] = useState<AttendanceOfflineStore>(() => createIndexedDbAttendanceStore());
  const [pendingOffline, setPendingOffline] = useState<PendingAttendance[]>([]);
  const syncingRef = useRef(false);
  const isSupervisor = role === 'ADMIN' || role === 'CONTADOR';
  const isAdmin = role === 'ADMIN';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'attendance') {
        const result = await api.listAttendance(token, isSupervisor ? { branchId, limit: 100 } : { limit: 100 });
        setRecords(result.records);
      } else if (tab === 'leave') {
        const result = await api.listLeaveRequests(token, isSupervisor ? { branchId, limit: 100 } : { limit: 100 });
        setLeaves(result.leaveRequests);
      } else if (tab === 'employees' || (tab === 'benefits' && isSupervisor)) {
        const result = await api.listEmployees(token, branchId);
        setEmployees(result.employees);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar la información de RRHH.'));
    } finally {
      setLoading(false);
    }
  }, [token, tab, branchId, isSupervisor, onUnauthorized]);

  useEffect(() => {
    setNotice(null);
    void load();
  }, [load]);

  const refreshOffline = useCallback(async () => {
    try {
      setPendingOffline(await offlineStore.list());
    } catch {
      setPendingOffline([]);
    }
  }, [offlineStore]);

  const syncOffline = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      const result = await syncPendingAttendance(offlineStore, (payload) => api.recordAttendance(token, payload));
      if (result.authFailed) {
        onUnauthorized();
        return;
      }
      if (result.synced > 0) {
        notify(`${result.synced} marca(s) offline sincronizada(s).`);
        void load();
      }
      if (result.remaining > 0 && result.synced === 0) {
        setError(ERROR_MESSAGES.SYNC_FAILED ?? 'No se pudieron sincronizar las marcas pendientes.');
      }
      await refreshOffline();
    } catch {
      await refreshOffline();
    } finally {
      syncingRef.current = false;
    }
  }, [offlineStore, token, onUnauthorized, load, refreshOffline]);

  useEffect(() => {
    void refreshOffline();
    const handleOnline = () => void syncOffline();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshOffline, syncOffline]);

  useEffect(() => {
    setPreview(null);
    if (tab !== 'benefits') return;
    const targetId = isSupervisor ? selectedEmployeeId : currentEmployeeId ?? '';
    if (!targetId) return;
    let cancelled = false;
    api
      .getBenefitsPreview(token, targetId)
      .then((result) => {
        if (!cancelled) setPreview(result.preview);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo calcular la vista previa laboral.'));
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isSupervisor, selectedEmployeeId, currentEmployeeId, token, onUnauthorized]);

  function notify(text: string) {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 5000);
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Recursos humanos y MITRAB</p>
          <h1>RRHH y asistencia</h1>
          <p className="muted">
            Asistencia GPS con geocerca de 120 m, permisos, ficha de empleados y vista previa de prestaciones según
            MITRAB.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <Icon name="refresh" size={17} />
          Actualizar
        </button>
      </header>
      {notice && <p className="alert alert-success" role="status"><Icon name="check" size={16} />{notice}</p>}
      {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}

      <div className="tab-bar" role="tablist" aria-label="Secciones de RRHH">
        <button type="button" role="tab" aria-selected={tab === 'attendance'} className={`tab-button ${tab === 'attendance' ? 'active' : ''}`} onClick={() => setTab('attendance')}>Asistencia</button>
        <button type="button" role="tab" aria-selected={tab === 'leave'} className={`tab-button ${tab === 'leave' ? 'active' : ''}`} onClick={() => setTab('leave')}>Permisos</button>
        {isSupervisor && (
          <button type="button" role="tab" aria-selected={tab === 'employees'} className={`tab-button ${tab === 'employees' ? 'active' : ''}`} onClick={() => setTab('employees')}>Empleados</button>
        )}
        {isSupervisor && (
          <button type="button" role="tab" aria-selected={tab === 'payroll'} className={`tab-button ${tab === 'payroll' ? 'active' : ''}`} onClick={() => setTab('payroll')}>Planilla</button>
        )}
        <button type="button" role="tab" aria-selected={tab === 'benefits'} className={`tab-button ${tab === 'benefits' ? 'active' : ''}`} onClick={() => setTab('benefits')}>Prestaciones</button>
      </div>

      {tab === 'attendance' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Marcas de asistencia</h2>
              <p className="muted">Todo intento se registra con distancia, precisión y banderas de geocerca o precisión baja.</p>
            </div>
            <div className="toolbar-actions">
              {pendingOffline.length > 0 && (
                <button type="button" className="btn btn-secondary" onClick={() => void syncOffline()}>
                  Sincronizar pendientes ({pendingOffline.length})
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={() => setPunchModal(true)}>
                <Icon name="mapPin" size={17} />
                Marcar asistencia
              </button>
            </div>
          </div>
          {pendingOffline.length > 0 && (
            <p className="alert alert-warning">Hay {pendingOffline.length} marca(s) guardadas en este dispositivo pendientes de sincronizar.</p>
          )}
          {loading ? (
            <div className="loading-block">Cargando asistencias…</div>
          ) : records.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="calendar" size={28} /></span>
              <h3>Sin marcas registradas</h3>
              <p>Las marcas de entrada y salida aparecerán aquí.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Empleado</th>
                    <th>Tipo</th>
                    <th>Hora registrada</th>
                    <th>Distancia / precisión</th>
                    <th>Banderas</th>
                    {isAdmin && <th aria-label="Acciones" />}
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <td><strong>{record.employeeName}</strong></td>
                      <td>{ATTENDANCE_LABELS[record.type] ?? record.type}</td>
                      <td>
                        {formatDateTime(record.recordedAt)}
                        {record.clientRecordedAt && (
                          <span className="cell-sub">Cliente: {formatDateTime(record.clientRecordedAt)}</span>
                        )}
                        {record.isOfflineSync && <span className="cell-sub">Sincronizado offline</span>}
                      </td>
                      <td className="tabular">
                        {record.distanceMeters} m / {record.accuracyMeters === '0.00' && record.lowAccuracyFlag ? 'sin precisión' : `±${record.accuracyMeters} m`}
                      </td>
                      <td>
                        <span className={`badge ${record.outOfGeofenceFlag ? 'badge-danger' : 'badge-success'}`}>
                          {record.outOfGeofenceFlag ? 'Fuera de geocerca' : 'En geocerca'}
                        </span>
                        {record.lowAccuracyFlag && <span className="badge badge-warning settings-inline-badge">Precisión baja</span>}
                      </td>
                      {isAdmin && (
                        <td className="cell-actions">
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCorrectRecord(record)}>
                            Corregir
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'leave' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Solicitudes de permiso</h2>
              <p className="muted">Vacaciones, enfermedad, permisos sin goce y maternidad.</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setLeaveModal(true)}>
              <Icon name="plus" size={17} />
              Solicitar permiso
            </button>
          </div>
          {loading ? (
            <div className="loading-block">Cargando solicitudes…</div>
          ) : leaves.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="calendar" size={28} /></span>
              <h3>Sin solicitudes</h3>
              <p>Las solicitudes de permiso aparecerán aquí.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Empleado</th>
                    <th>Tipo</th>
                    <th>Fechas</th>
                    <th>Días</th>
                    <th>Motivo</th>
                    <th>Estado</th>
                    {isAdmin && <th aria-label="Acciones" />}
                  </tr>
                </thead>
                <tbody>
                  {leaves.map((leave) => (
                    <tr key={leave.id}>
                      <td><strong>{leave.employeeName}</strong></td>
                      <td>{LEAVE_LABELS[leave.type] ?? leave.type}</td>
                      <td>{formatDate(leave.startDate)} — {formatDate(leave.endDate)}</td>
                      <td className="tabular">{leave.daysCount}</td>
                      <td>{leave.reason}</td>
                      <td>
                        <span className={`badge ${leave.status === 'APPROVED' ? 'badge-success' : leave.status === 'REJECTED' ? 'badge-danger' : 'badge-warning'}`}>
                          {LEAVE_STATUS_LABELS[leave.status] ?? leave.status}
                        </span>
                      </td>
                      {isAdmin && (
                        <td className="cell-actions">
                          {leave.status === 'PENDING' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => void resolveLeave(leave.id, 'APPROVED')}
                              >
                                Aprobar
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => void resolveLeave(leave.id, 'REJECTED')}
                              >
                                Rechazar
                              </button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'employees' && isSupervisor && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Empleados de la sucursal</h2>
              <p className="muted">Ficha laboral, salario base y política de geocerca.</p>
            </div>
            {isAdmin && (
              <button type="button" className="btn btn-primary" onClick={() => setEmployeeModal('new')}>
                <Icon name="plus" size={17} />
                Nuevo empleado
              </button>
            )}
          </div>
          {loading ? (
            <div className="loading-block">Cargando empleados…</div>
          ) : employees.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="users" size={28} /></span>
              <h3>Sin empleados</h3>
              <p>Registra la primera ficha de empleado para habilitar asistencia y prestaciones.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Empleado</th>
                    <th>Cédula / INSS</th>
                    <th>Ingreso</th>
                    <th>Contacto</th>
                    <th>Salario base</th>
                    <th>Rol operativo</th>
                    {isAdmin && <th aria-label="Acciones" />}
                  </tr>
                </thead>
                <tbody>
                  {employees.map((employee) => (
                    <tr key={employee.id}>
                      <td>
                        <strong>{employee.fullName}</strong>
                        <span className="cell-sub">{employee.username} · {employee.email}</span>
                      </td>
                      <td>
                        {employee.nationalId}
                        <span className="cell-sub">{employee.inssNumber ?? 'Sin INSS'}</span>
                      </td>
                      <td>{formatDate(employee.hireDate)}</td>
                      <td>
                        {employee.mobilePhone ?? 'Sin celular'}
                        {employee.homePhone && <span className="cell-sub">Tel. {employee.homePhone}</span>}
                        {employee.emergencyContactName && (
                          <span className="cell-sub">Emergencia: {employee.emergencyContactName} · {employee.emergencyContactPhone}</span>
                        )}
                      </td>
                      <td className="tabular">{formatMoney(employee.baseSalaryNio, 'NIO')}</td>
                      <td>
                        {employee.isCourier ? 'Repartidor' : 'Interno'}
                        {employee.vehiclePlate ? ` · ${employee.vehiclePlate}` : ''}
                        {employee.outsideGeofenceOk && <span className="cell-sub">Fuera de geocerca autorizado</span>}
                      </td>
                      {isAdmin && (
                        <td className="cell-actions">
                          <button type="button" className="icon-button bordered" onClick={() => setEmployeeModal(employee)} aria-label={`Editar ${employee.fullName}`}>
                            <Icon name="edit" size={16} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'payroll' && isSupervisor && (
        <PayrollPanel
          token={token}
          branchId={branchId}
          branchName={branchName}
          onUnauthorized={onUnauthorized}
          onError={setError}
          onNotice={notify}
        />
      )}

      {tab === 'benefits' && (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Vista previa de prestaciones</h2>
              <p className="muted">Vacaciones, aguinaldo, indemnización, INSS/INATEC e IR según configuración vigente.</p>
            </div>
            {isSupervisor && (
              <select
                className="settings-select"
                aria-label="Empleado para prestaciones"
                value={selectedEmployeeId}
                onChange={(event) => setSelectedEmployeeId(event.target.value)}
              >
                <option value="">Selecciona un empleado</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.fullName}</option>
                ))}
              </select>
            )}
          </div>
          {!isSupervisor && !currentEmployeeId && (
            <p className="muted">Tu usuario no tiene ficha de empleado vinculada.</p>
          )}
          {isSupervisor && !selectedEmployeeId && (
            <p className="muted">Selecciona un empleado para calcular sus prestaciones.</p>
          )}
          {preview && (
            <div className="summary-grid">
              <div className="panel">
                <h3>Vacaciones</h3>
                <p className="tabular">Saldo: <strong>{preview.vacationBalance.balanceDays} días</strong></p>
                <p className="muted">Acumulados {preview.vacationBalance.accruedDays} · tomados {preview.vacationBalance.takenDays}</p>
              </div>
              <div className="panel">
                <h3>Aguinaldo</h3>
                <p className="tabular"><strong>{formatMoney(preview.aguinaldo.accruedNio, 'NIO')}</strong></p>
                <p className="muted">Período {preview.aguinaldo.periodStart} a {preview.aguinaldo.periodEnd} · {preview.aguinaldo.daysInPeriod} días</p>
              </div>
              <div className="panel">
                <h3>Indemnización Art. 45</h3>
                <p className="tabular">{preview.severance.days} días{preview.severance.amountNio ? ` · ${formatMoney(preview.severance.amountNio, 'NIO')}` : ''}</p>
                <p className="muted">Antigüedad: {preview.severance.fullYears} años completos</p>
              </div>
              <div className="panel">
                <h3>INSS e INATEC</h3>
                <p className="tabular">Laboral: {formatMoney(preview.inss.employeeNio, 'NIO')}</p>
                <p className="muted">Patronal: {formatMoney(preview.inss.employerNio, 'NIO')} · INATEC: {formatMoney(preview.inss.inatecNio, 'NIO')}</p>
                <p className="muted">Base de cotización: {formatMoney(preview.inss.contributionBaseNio, 'NIO')}</p>
                {preview.inss.minimumWageWarning && <p className="alert alert-warning">Salario base menor al salario mínimo configurado.</p>}
              </div>
              <div className="panel">
                <h3>IR mensual</h3>
                <p className="tabular">Retención: <strong>{formatMoney(preview.ir.monthlyRetentionNio, 'NIO')}</strong></p>
                <p className="muted">Neto estimado: {formatMoney(preview.ir.netNio, 'NIO')}</p>
              </div>
            </div>
          )}
        </section>
      )}

      {punchModal && (
        <AttendancePunchModal
          token={token}
          store={offlineStore}
          onClose={() => setPunchModal(false)}
          onSaved={(record) => {
            setPunchModal(false);
            notify(`Asistencia registrada: ${ATTENDANCE_LABELS[record.type] ?? record.type} (${record.distanceMeters} m).`);
            void load();
          }}
          onQueued={() => {
            setPunchModal(false);
            notify('Sin conexión: marca guardada en IndexedDB. Se sincronizará al recuperar señal.');
            void refreshOffline();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {leaveModal && (
        <LeaveRequestModal
          token={token}
          onClose={() => setLeaveModal(false)}
          onSaved={() => {
            setLeaveModal(false);
            notify('Solicitud de permiso registrada.');
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {correctRecord && (
        <CorrectAttendanceModal
          token={token}
          record={correctRecord}
          onClose={() => setCorrectRecord(null)}
          onSaved={() => {
            setCorrectRecord(null);
            notify('Marca corregida con auditoría.');
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
      {employeeModal && (
        <EmployeeFormModal
          token={token}
          branchId={branchId}
          employee={employeeModal === 'new' ? null : employeeModal}
          onClose={() => setEmployeeModal(null)}
          onSaved={() => {
            setEmployeeModal(null);
            notify('Ficha de empleado guardada.');
            void load();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );

  async function resolveLeave(id: string, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api.resolveLeaveRequest(token, id, decision);
      notify(decision === 'APPROVED' ? 'Solicitud aprobada.' : 'Solicitud rechazada.');
      void load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo resolver la solicitud.'));
    }
  }
}

function AttendancePunchModal({
  token,
  store,
  onClose,
  onSaved,
  onQueued,
  onUnauthorized,
}: {
  token: string;
  store: AttendanceOfflineStore;
  onClose: () => void;
  onSaved: (record: AttendanceRecord) => void;
  onQueued: () => void;
  onUnauthorized: () => void;
}) {
  const [type, setType] = useState<AttendanceType>('CHECK_IN');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!navigator.geolocation) {
      setError('El dispositivo no soporta geolocalización.');
      return;
    }
    setSubmitting(true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
      });
      const payload = {
        idempotencyKey,
        type,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracyMeters: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueuePendingAttendance(store, payload);
        onQueued();
        return;
      }
      try {
        const result = await api.recordAttendance(token, payload);
        onSaved(result.record);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (err instanceof TypeError) {
          await enqueuePendingAttendance(store, payload);
          onQueued();
          return;
        }
        throw err;
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (!(err instanceof ApiError) && err && typeof err === 'object' && 'code' in err) {
        setError('No se pudo obtener el GPS. Activa la ubicación e inténtalo de nuevo.');
      } else {
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo registrar la asistencia.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Marcar asistencia"
      subtitle="Se usa tu ubicación GPS real. No se rechaza por precisión baja; se registra con banderas."
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="punch-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Obteniendo GPS…' : 'Registrar marca'}
          </button>
        </>
      }
    >
      <form id="punch-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="punch-type">Tipo de marca</label>
          <select id="punch-type" value={type} onChange={(event) => setType(event.target.value as AttendanceType)}>
            {Object.entries(ATTENDANCE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </form>
    </Modal>
  );
}

function LeaveRequestModal({
  token,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [type, setType] = useState<LeaveType>('VACATION');
  const [startDate, setStartDate] = useState(nicaraguaTodayDateOnly());
  const [endDate, setEndDate] = useState(nicaraguaTodayDateOnly());
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (endDate < startDate) {
      setError('La fecha final debe ser igual o posterior a la inicial.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Describe el motivo del permiso.');
      return;
    }
    setSubmitting(true);
    try {
      await api.createLeaveRequest(token, { type, startDate, endDate, reason: reason.trim() });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo registrar la solicitud.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Solicitar permiso"
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="leave-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Enviando…' : 'Enviar solicitud'}
          </button>
        </>
      }
    >
      <form id="leave-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="leave-type">Tipo</label>
          <select id="leave-type" value={type} onChange={(event) => setType(event.target.value as LeaveType)}>
            {Object.entries(LEAVE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="leave-start">Desde</label>
            <input id="leave-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="leave-end">Hasta</label>
            <input id="leave-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} required />
          </div>
        </div>
        <div className="field">
          <label htmlFor="leave-reason">Motivo</label>
          <textarea id="leave-reason" rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} required />
        </div>
      </form>
    </Modal>
  );
}

function CorrectAttendanceModal({
  token,
  record,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  record: AttendanceRecord;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [type, setType] = useState<AttendanceType>(record.type);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (reason.trim().length < 5) {
      setError('El motivo debe tener al menos 5 caracteres.');
      return;
    }
    setSubmitting(true);
    try {
      await api.correctAttendance(token, record.id, { type, reason: reason.trim() });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo corregir la marca.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Corregir marca"
      subtitle={`${record.employeeName} · ${formatDateTime(record.recordedAt)} · solo ADMIN con auditoría`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="correct-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : 'Guardar corrección'}
          </button>
        </>
      }
    >
      <form id="correct-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="field">
          <label htmlFor="correct-type">Tipo corregido</label>
          <select id="correct-type" value={type} onChange={(event) => setType(event.target.value as AttendanceType)}>
            {Object.entries(ATTENDANCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="correct-reason">Motivo de la corrección</label>
          <textarea id="correct-reason" rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} required />
        </div>
      </form>
    </Modal>
  );
}

function EmployeeFormModal({
  token,
  branchId,
  employee,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  branchId: string;
  employee: Employee | null;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [users, setUsers] = useState<Array<{ id: string; fullName: string; username: string; role: string }>>([]);
  const [userId, setUserId] = useState('');
  const [nationalId, setNationalId] = useState(employee?.nationalId ?? '');
  const [inssNumber, setInssNumber] = useState(employee?.inssNumber ?? '');
  const [birthDate, setBirthDate] = useState(employee?.birthDate ?? '');
  const [gender, setGender] = useState(employee?.gender ?? '');
  const [maritalStatus, setMaritalStatus] = useState(employee?.maritalStatus ?? '');
  const [nationality, setNationality] = useState(employee?.nationality ?? '');
  const [address, setAddress] = useState(employee?.address ?? '');
  const [mobilePhone, setMobilePhone] = useState(employee?.mobilePhone ?? '');
  const [homePhone, setHomePhone] = useState(employee?.homePhone ?? '');
  const [jobTitle, setJobTitle] = useState(employee?.jobTitle ?? '');
  const [emergencyContactName, setEmergencyContactName] = useState(employee?.emergencyContactName ?? '');
  const [emergencyContactRelationship, setEmergencyContactRelationship] = useState(employee?.emergencyContactRelationship ?? '');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(employee?.emergencyContactPhone ?? '');
  const [dependentsCount, setDependentsCount] = useState(employee?.dependentsCount != null ? String(employee.dependentsCount) : '');
  const [hireDate, setHireDate] = useState(employee?.hireDate ?? nicaraguaTodayDateOnly());
  const [terminationDate, setTerminationDate] = useState(employee?.terminationDate ?? '');
  const [baseSalaryNio, setBaseSalaryNio] = useState(employee?.baseSalaryNio ?? '');
  const [isCourier, setIsCourier] = useState(employee?.isCourier ?? false);
  const [vehiclePlate, setVehiclePlate] = useState(employee?.vehiclePlate ?? '');
  const [outsideGeofenceOk, setOutsideGeofenceOk] = useState(employee?.outsideGeofenceOk ?? false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (employee) return;
    let cancelled = false;
    api
      .listUsers(token)
      .then((result) => {
        if (!cancelled) setUsers(result.users);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) onUnauthorized();
        else setError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar los usuarios.'));
      });
    return () => {
      cancelled = true;
    };
  }, [employee, token, onUnauthorized]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(baseSalaryNio.trim()) || Number(baseSalaryNio) <= 0) {
      setError('Ingresa un salario base válido mayor que cero.');
      return;
    }
    if (!employee && !userId) {
      setError('Selecciona el usuario de la ficha.');
      return;
    }
    if ((emergencyContactName.trim() && !emergencyContactPhone.trim()) || (!emergencyContactName.trim() && emergencyContactPhone.trim())) {
      setError('Si registras contacto de emergencia, indica nombre y teléfono.');
      return;
    }
    const parsedDependents = dependentsCount.trim() === '' ? null : Number(dependentsCount);
    if (parsedDependents !== null && (!Number.isInteger(parsedDependents) || parsedDependents < 0 || parsedDependents > 30)) {
      setError('Los dependientes deben ser un número entero entre 0 y 30.');
      return;
    }
    const personalDetails = {
      birthDate: birthDate || null,
      gender: gender.trim() || null,
      maritalStatus: maritalStatus.trim() || null,
      nationality: nationality.trim() || null,
      address: address.trim() || null,
      mobilePhone: mobilePhone.trim() || null,
      homePhone: homePhone.trim() || null,
      jobTitle: jobTitle.trim() || null,
      emergencyContactName: emergencyContactName.trim() || null,
      emergencyContactRelationship: emergencyContactRelationship.trim() || null,
      emergencyContactPhone: emergencyContactPhone.trim() || null,
      dependentsCount: parsedDependents,
    };
    setSubmitting(true);
    try {
      if (employee) {
        await api.updateEmployee(token, employee.id, {
          nationalId: nationalId.trim(),
          inssNumber: inssNumber.trim() || null,
          ...personalDetails,
          hireDate,
          terminationDate: terminationDate || null,
          baseSalaryNio: baseSalaryNio.trim(),
          isCourier,
          vehiclePlate: vehiclePlate.trim() || null,
          outsideGeofenceOk,
        });
      } else {
        await api.createEmployee(token, {
          userId,
          branchId,
          nationalId: nationalId.trim(),
          inssNumber: inssNumber.trim() || null,
          ...personalDetails,
          hireDate,
          baseSalaryNio: baseSalaryNio.trim(),
          isCourier,
          vehiclePlate: vehiclePlate.trim() || null,
          outsideGeofenceOk,
        });
      }
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo guardar la ficha de empleado.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={employee ? 'Editar empleado' : 'Nuevo empleado'}
      subtitle={employee ? employee.fullName : 'Vincula un usuario existente con una ficha laboral.'}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancelar</button>
          <button type="submit" form="employee-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : 'Guardar empleado'}
          </button>
        </>
      }
    >
      <form id="employee-form" className="form-stack" onSubmit={handleSubmit}>
        {error && <p className="alert alert-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <div className="form-grid two">
          {!employee && (
            <div className="field">
              <label htmlFor="employee-user">Usuario</label>
              <select id="employee-user" value={userId} onChange={(event) => setUserId(event.target.value)} required>
                <option value="">Selecciona un usuario</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>{user.fullName} ({user.username})</option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="employee-national-id">Cédula / identificación</label>
            <input id="employee-national-id" value={nationalId} onChange={(event) => setNationalId(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="employee-inss">Número INSS</label>
            <input id="employee-inss" value={inssNumber} onChange={(event) => setInssNumber(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="employee-hire-date">Fecha de ingreso</label>
            <input id="employee-hire-date" type="date" value={hireDate} onChange={(event) => setHireDate(event.target.value)} required />
          </div>
          {employee && (
            <div className="field">
              <label htmlFor="employee-termination-date">Fecha de terminación</label>
              <input id="employee-termination-date" type="date" value={terminationDate} onChange={(event) => setTerminationDate(event.target.value)} />
            </div>
          )}
          <div className="field">
            <label htmlFor="employee-salary">Salario base mensual (NIO)</label>
            <input id="employee-salary" inputMode="decimal" value={baseSalaryNio} onChange={(event) => setBaseSalaryNio(event.target.value)} placeholder="0.00" required />
          </div>
          <div className="field">
            <label htmlFor="employee-plate">Placa de vehículo</label>
            <input id="employee-plate" value={vehiclePlate} onChange={(event) => setVehiclePlate(event.target.value)} />
          </div>
        </div>
        <h3 className="form-section-title">Datos personales y puesto</h3>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="employee-birth-date">Fecha de nacimiento</label>
            <input id="employee-birth-date" type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="employee-gender">Sexo</label>
            <select id="employee-gender" value={gender} onChange={(event) => setGender(event.target.value)}>
              <option value="">Selecciona</option>
              <option value="M">Masculino</option>
              <option value="F">Femenino</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="employee-marital-status">Estado civil</label>
            <select id="employee-marital-status" value={maritalStatus} onChange={(event) => setMaritalStatus(event.target.value)}>
              <option value="">Selecciona</option>
              <option value="SOLTERO">Soltero/a</option>
              <option value="CASADO">Casado/a</option>
              <option value="UNION_DE_HECHO">Unión de hecho</option>
              <option value="DIVORCIADO">Divorciado/a</option>
              <option value="VIUDO">Viudo/a</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="employee-nationality">Nacionalidad</label>
            <input id="employee-nationality" value={nationality} onChange={(event) => setNationality(event.target.value)} placeholder="Nicaragüense" />
          </div>
          <div className="field">
            <label htmlFor="employee-job-title">Cargo</label>
            <input id="employee-job-title" value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="employee-dependents">Número de dependientes</label>
            <input id="employee-dependents" type="number" min={0} max={30} value={dependentsCount} onChange={(event) => setDependentsCount(event.target.value)} />
          </div>
        </div>
        <h3 className="form-section-title">Contacto</h3>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="employee-address">Dirección</label>
            <input id="employee-address" value={address} onChange={(event) => setAddress(event.target.value)} maxLength={300} />
          </div>
          <div className="field">
            <label htmlFor="employee-mobile">Celular</label>
            <input id="employee-mobile" value={mobilePhone} onChange={(event) => setMobilePhone(event.target.value)} placeholder="88881234" />
          </div>
          <div className="field">
            <label htmlFor="employee-home-phone">Teléfono</label>
            <input id="employee-home-phone" value={homePhone} onChange={(event) => setHomePhone(event.target.value)} placeholder="27821234" />
          </div>
        </div>
        <h3 className="form-section-title">Contacto de emergencia</h3>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="employee-emergency-name">Nombre</label>
            <input id="employee-emergency-name" value={emergencyContactName} onChange={(event) => setEmergencyContactName(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="employee-emergency-relationship">Parentesco</label>
            <input id="employee-emergency-relationship" value={emergencyContactRelationship} onChange={(event) => setEmergencyContactRelationship(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="employee-emergency-phone">Teléfono</label>
            <input id="employee-emergency-phone" value={emergencyContactPhone} onChange={(event) => setEmergencyContactPhone(event.target.value)} placeholder="87771234" />
          </div>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={isCourier} onChange={(event) => setIsCourier(event.target.checked)} />
          <span>Es repartidor / motomandado</span>
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={outsideGeofenceOk} onChange={(event) => setOutsideGeofenceOk(event.target.checked)} />
          <span>Permitir marcas fuera de geocerca (siempre auditadas)</span>
        </label>
      </form>
    </Modal>
  );
}
