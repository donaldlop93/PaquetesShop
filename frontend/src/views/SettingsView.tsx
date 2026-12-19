import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type BranchDetail,
  type CreateBranchInput,
  type CreateUserInput,
  type LockerAdminRequest,
  type ManagedUser,
  type SystemSettings,
  type UpdateBranchInput,
  type UpdateUserInput,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { describeError, formatDateTime, ROLE_LABELS } from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  FORBIDDEN: 'Solo un administrador puede administrar sucursales y usuarios.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  BRANCH_CODE_CONFLICT: 'Ya existe una sucursal con ese código.',
  BRANCH_NOT_FOUND: 'La sucursal ya no existe. Actualiza la lista.',
  MAIN_BRANCH_REQUIRED: 'Debe existir una sucursal principal activa.',
  INVALID_BRANCHES: 'Selecciona al menos una sucursal activa válida.',
  USER_CONFLICT: 'El nombre de usuario o correo ya está registrado.',
  USER_NOT_FOUND: 'El usuario ya no existe. Actualiza la lista.',
  SELF_DEACTIVATION_FORBIDDEN: 'No puedes desactivar tu propio usuario.',
  LAST_ADMIN_REQUIRED: 'Debe quedar al menos un administrador activo.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const ROLE_OPTIONS = ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR', 'REPARTIDOR'];
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,40}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type SettingsTab = 'branches' | 'users' | 'rules' | 'lockers';

interface SettingsViewProps {
  token: string;
  currentUserId: string;
  onUnauthorized: () => void;
  onBranchesChanged: () => void | Promise<void>;
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

export function SettingsView({
  token,
  currentUserId,
  onUnauthorized,
  onBranchesChanged,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('branches');
  const [branches, setBranches] = useState<BranchDetail[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [branchForm, setBranchForm] = useState<BranchDetail | 'new' | null>(null);
  const [userForm, setUserForm] = useState<ManagedUser | 'new' | null>(null);
  const [resetTarget, setResetTarget] = useState<ManagedUser | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [lockerRequests, setLockerRequests] = useState<LockerAdminRequest[]>([]);
  const [lockerTarget, setLockerTarget] = useState<LockerAdminRequest | null>(null);
  const [lockerBox, setLockerBox] = useState('');
  const [savingLocker, setSavingLocker] = useState(false);

  const handleError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, fallback));
    },
    [onUnauthorized],
  );

  const loadBranches = useCallback(async () => {
    try {
      const result = await api.listBranches(token);
      setBranches(result.branches);
    } catch (err) {
      handleError(err, 'No se pudieron cargar las sucursales.');
    }
  }, [token, handleError]);

  const loadUsers = useCallback(async () => {
    try {
      const result = await api.listUsers(token);
      setUsers(result.users);
    } catch (err) {
      handleError(err, 'No se pudieron cargar los usuarios.');
    }
  }, [token, handleError]);

  const loadSettings = useCallback(async () => {
    try {
      const result = await api.getSettings(token);
      setSettings(result.settings);
    } catch (err) {
      handleError(err, 'No se pudieron cargar las reglas del sistema.');
    }
  }, [token, handleError]);

  const loadLockers = useCallback(async () => {
    try {
      const result = await api.listLockerRequests(token);
      setLockerRequests(result.requests);
    } catch (err) {
      handleError(err, 'No se pudieron cargar las solicitudes de casillero.');
    }
  }, [token, handleError]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    await Promise.all([loadBranches(), loadUsers(), loadSettings(), loadLockers()]);
    setLoading(false);
  }, [loadBranches, loadUsers, loadSettings, loadLockers]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 5000);
  }, []);

  const filteredUsers = useMemo(() => {
    const term = search.trim().toLowerCase();
    return users.filter((user) => {
      if (roleFilter && user.role !== roleFilter) return false;
      if (!term) return true;
      return (
        user.fullName.toLowerCase().includes(term) ||
        user.username.toLowerCase().includes(term) ||
        user.email.toLowerCase().includes(term)
      );
    });
  }, [users, search, roleFilter]);

  const activeBranches = useMemo(() => branches.filter((branch) => branch.active), [branches]);

  function handleBranchSaved(branch: BranchDetail, created: boolean) {
    setBranchForm(null);
    setError(null);
    showNotice(
      created
        ? `Sucursal ${branch.code} · ${branch.name} creada correctamente.`
        : `Sucursal ${branch.code} · ${branch.name} actualizada.`,
    );
    void loadBranches();
    void loadUsers();
    void onBranchesChanged();
  }

  async function processLocker(request: LockerAdminRequest, status: 'ASSIGNED' | 'REJECTED', boxNumber?: string) {
    setSavingLocker(true);
    setError(null);
    try {
      await api.updateLockerRequest(token, request.id, { status, boxNumber: boxNumber?.trim() || null });
      setLockerTarget(null);
      setLockerBox('');
      showNotice(status === 'ASSIGNED' ? 'Solicitud de casillero asignada.' : 'Solicitud de casillero rechazada.');
      void loadLockers();
    } catch (err) {
      handleError(err, 'No se pudo actualizar la solicitud de casillero.');
    } finally {
      setSavingLocker(false);
    }
  }

  async function saveSettings(patch: { autoLockerEnabled?: boolean; cargotrackSyncEnabled?: boolean }) {
    setSavingSettings(true);
    setError(null);
    try {
      const result = await api.updateSettings(token, patch);
      setSettings(result.settings);
      showNotice('Reglas del sistema actualizadas.');
    } catch (err) {
      handleError(err, 'No se pudieron guardar las reglas del sistema.');
    } finally {
      setSavingSettings(false);
    }
  }

  function handleUserSaved(user: ManagedUser, created: boolean) {
    setUserForm(null);
    setError(null);
    showNotice(
      created
        ? `Usuario ${user.username} creado con rol ${roleLabel(user.role)}.`
        : `Usuario ${user.username} actualizado.`,
    );
    void loadUsers();
    void onBranchesChanged();
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Administración</p>
          <h1>Configuración</h1>
          <p className="muted">
            Sucursales con geocerca para asistencia, usuarios, roles y acceso por sucursal.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void loadAll()}
          disabled={loading}
        >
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

      <div className="tab-bar" role="tablist" aria-label="Secciones de configuración">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'branches'}
          className={`tab-button ${tab === 'branches' ? 'active' : ''}`}
          onClick={() => setTab('branches')}
        >
          <Icon name="mapPin" size={17} />
          Sucursales ({branches.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'users'}
          className={`tab-button ${tab === 'users' ? 'active' : ''}`}
          onClick={() => setTab('users')}
        >
          <Icon name="users" size={17} />
          Usuarios ({users.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rules'}
          className={`tab-button ${tab === 'rules' ? 'active' : ''}`}
          onClick={() => setTab('rules')}
        >
          <Icon name="settings" size={17} />
          Reglas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'lockers'}
          className={`tab-button ${tab === 'lockers' ? 'active' : ''}`}
          onClick={() => setTab('lockers')}
        >
          <Icon name="package" size={17} />
          Casilleros ({lockerRequests.filter((row) => row.status.startsWith('PENDING')).length})
        </button>
      </div>

      {loading ? (
        <div className="loading-block">Cargando configuración…</div>
      ) : tab === 'lockers' ? (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Solicitudes de casillero</h2>
              <p className="muted">Solicitudes recibidas desde el sitio público. Asigna un casillero o rechaza la solicitud.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadLockers()}>Actualizar</button>
          </div>
          {lockerRequests.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Icon name="package" size={28} /></span>
              <h3>Sin solicitudes</h3>
              <p>Las solicitudes del formulario público aparecerán aquí.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Contacto</th>
                    <th>Dirección / notas</th>
                    <th>Estado</th>
                    <th>Casillero</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {lockerRequests.map((request) => (
                    <tr key={request.id}>
                      <td>
                        <strong>{request.fullName}</strong>
                        <span className="cell-sub">{formatDateTime(request.createdAt)}</span>
                      </td>
                      <td>
                        {request.phone}
                        {request.email && <span className="cell-sub">{request.email}</span>}
                      </td>
                      <td>
                        {request.address ?? '—'}
                        {request.notes && <span className="cell-sub">{request.notes}</span>}
                      </td>
                      <td>
                        <span className={`badge ${request.status === 'ASSIGNED' ? 'badge-success' : request.status === 'REJECTED' ? 'badge-danger' : 'badge-warning'}`}>
                          {request.status === 'PENDING_REVIEW' ? 'Pendiente revisión' : request.status === 'PENDING_PROVIDER' ? 'Pendiente proveedor' : request.status === 'ASSIGNED' ? 'Asignado' : 'Rechazado'}
                        </span>
                      </td>
                      <td>{request.boxNumber ?? '—'}</td>
                      <td className="cell-actions">
                        {request.status.startsWith('PENDING') && (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setLockerTarget(request); setLockerBox(''); }}>Asignar</button>
                            <button type="button" className="btn btn-secondary btn-sm" disabled={savingLocker} onClick={() => void processLocker(request, 'REJECTED')}>Rechazar</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : tab === 'rules' ? (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Reglas del sistema</h2>
              <p className="muted">Cambios auditados. Solo administradores.</p>
            </div>
          </div>
          <div className="form-stack">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={settings?.autoLockerEnabled ?? false}
                disabled={savingSettings || !settings}
                onChange={(event) => void saveSettings({ autoLockerEnabled: event.target.checked })}
              />
              <span>
                <strong>Auto-locker CargoTrack</strong>
                <small className="cell-sub">Permite crear casilleros automáticamente desde CargoTrack. Debe permanecer desactivado al lanzamiento si no está validado.</small>
              </span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={settings?.cargotrackSyncEnabled ?? true}
                disabled={savingSettings || !settings}
                onChange={(event) => void saveSettings({ cargotrackSyncEnabled: event.target.checked })}
              />
              <span>
                <strong>Sincronización CargoTrack</strong>
                <small className="cell-sub">Activa la consulta de eventos y estados desde CargoTrack.</small>
              </span>
            </label>
            {settings?.updatedAt && (
              <p className="muted">Última actualización: {formatDateTime(settings.updatedAt)}</p>
            )}
          </div>
        </section>
      ) : tab === 'branches' ? (
        <section className="panel">
          <div className="toolbar">
            <div>
              <h2>Sucursales de la empresa</h2>
              <p className="muted">
                Una sucursal principal activa. Las sucursales inactivas conservan su histórico.
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setBranchForm('new')}>
              <Icon name="plus" size={17} />
              Nueva sucursal
            </button>
          </div>
          {branches.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="mapPin" size={28} />
              </span>
              <h3>No hay sucursales registradas</h3>
              <p>Crea la sucursal principal para comenzar a operar.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Sucursal</th>
                    <th>Contacto</th>
                    <th>Geocerca</th>
                    <th>Estado</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {branches.map((branch) => (
                    <tr key={branch.id}>
                      <td>
                        <strong>{branch.name}</strong>
                        <span className="cell-sub">
                          {branch.code}
                          {branch.isMain && (
                            <span className="badge badge-info settings-inline-badge">Principal</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span>{branch.address}</span>
                        <span className="cell-sub">{branch.phone}</span>
                      </td>
                      <td>
                        <span className="tabular">
                          {branch.latitude.toFixed(6)}, {branch.longitude.toFixed(6)}
                        </span>
                        <span className="cell-sub">Radio {branch.geofenceRadiusM} m</span>
                      </td>
                      <td>
                        <span className={`badge ${branch.active ? 'badge-success' : 'badge-neutral'}`}>
                          {branch.active ? 'Activa' : 'Inactiva'}
                        </span>
                      </td>
                      <td className="cell-actions">
                        <button
                          type="button"
                          className="icon-button bordered"
                          onClick={() => setBranchForm(branch)}
                          aria-label={`Editar ${branch.name}`}
                          title="Editar sucursal"
                        >
                          <Icon name="edit" size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="panel">
          <div className="toolbar">
            <div className="settings-filters">
              <div className="search-form settings-search">
                <span className="search-icon">
                  <Icon name="search" size={17} />
                </span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar por nombre, usuario o correo…"
                  aria-label="Buscar usuarios"
                />
              </div>
              <select
                className="settings-select"
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
                aria-label="Filtrar por rol"
              >
                <option value="">Todos los roles</option>
                {ROLE_OPTIONS.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role)}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setUserForm('new')}>
              <Icon name="plus" size={17} />
              Nuevo usuario
            </button>
          </div>
          {filteredUsers.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="users" size={28} />
              </span>
              <h3>{users.length === 0 ? 'No hay usuarios registrados' : 'Sin resultados'}</h3>
              <p>
                {users.length === 0
                  ? 'Crea el primer usuario administrador o cajero.'
                  : 'Prueba con otro término de búsqueda o filtro de rol.'}
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Usuario</th>
                    <th>Correo</th>
                    <th>Rol</th>
                    <th>Sucursales</th>
                    <th>Estado</th>
                    <th>Último acceso</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.fullName}</strong>
                        <span className="cell-sub">{user.username}</span>
                      </td>
                      <td>{user.email}</td>
                      <td>
                        <span className="badge badge-neutral">{roleLabel(user.role)}</span>
                      </td>
                      <td>
                        <span className="settings-branch-chips">
                          {user.branches.length === 0
                            ? 'Todas (ADMIN)'
                            : user.branches.map((branch) => (
                                <span
                                  key={branch.id}
                                  className={`badge ${branch.active ? 'badge-neutral' : 'badge-warning'}`}
                                  title={branch.active ? branch.name : `${branch.name} (inactiva)`}
                                >
                                  {branch.code}
                                </span>
                              ))}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${user.isActive ? 'badge-success' : 'badge-neutral'}`}>
                          {user.isActive ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : '—'}</td>
                      <td className="cell-actions settings-actions">
                        <button
                          type="button"
                          className="icon-button bordered"
                          onClick={() => setUserForm(user)}
                          aria-label={`Editar ${user.username}`}
                          title="Editar usuario"
                        >
                          <Icon name="edit" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-button bordered"
                          onClick={() => setResetTarget(user)}
                          aria-label={`Restablecer contraseña de ${user.username}`}
                          title="Restablecer contraseña"
                        >
                          <Icon name="refresh" size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <footer className="table-footer">
            <span>
              {filteredUsers.length} de {users.length} {users.length === 1 ? 'usuario' : 'usuarios'}
            </span>
          </footer>
        </section>
      )}

      {branchForm && (
        <BranchFormModal
          token={token}
          branch={branchForm === 'new' ? null : branchForm}
          onClose={() => setBranchForm(null)}
          onSaved={handleBranchSaved}
          onUnauthorized={onUnauthorized}
        />
      )}
      {userForm && (
        <UserFormModal
          token={token}
          user={userForm === 'new' ? null : userForm}
          currentUserId={currentUserId}
          activeBranches={activeBranches}
          onClose={() => setUserForm(null)}
          onSaved={handleUserSaved}
          onUnauthorized={onUnauthorized}
        />
      )}
      {lockerTarget && (
        <Modal
          title="Asignar casillero"
          subtitle={`${lockerTarget.fullName} · ${lockerTarget.phone}`}
          onClose={() => setLockerTarget(null)}
          size="sm"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setLockerTarget(null)} disabled={savingLocker}>Cancelar</button>
              <button type="button" className="btn btn-primary" disabled={savingLocker} onClick={() => void processLocker(lockerTarget, 'ASSIGNED', lockerBox)}>
                {savingLocker ? 'Guardando…' : 'Asignar'}
              </button>
            </>
          }
        >
          <div className="field">
            <label htmlFor="locker-box-number">Número de casillero / box</label>
            <input id="locker-box-number" value={lockerBox} onChange={(event) => setLockerBox(event.target.value)} maxLength={80} placeholder="BOX-..." />
          </div>
        </Modal>
      )}
      {resetTarget && (
        <ResetPasswordModal
          token={token}
          user={resetTarget}
          onClose={() => setResetTarget(null)}
          onSaved={(user) => {
            setResetTarget(null);
            setError(null);
            showNotice(`Contraseña actualizada para ${user.username}.`);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

interface BranchFormModalProps {
  token: string;
  branch: BranchDetail | null;
  onClose: () => void;
  onSaved: (branch: BranchDetail, created: boolean) => void;
  onUnauthorized: () => void;
}

function BranchFormModal({ token, branch, onClose, onSaved, onUnauthorized }: BranchFormModalProps) {
  const [code, setCode] = useState(branch?.code ?? '');
  const [name, setName] = useState(branch?.name ?? '');
  const [address, setAddress] = useState(branch?.address ?? '');
  const [phone, setPhone] = useState(branch?.phone ?? '');
  const [latitude, setLatitude] = useState(branch ? String(branch.latitude) : '');
  const [longitude, setLongitude] = useState(branch ? String(branch.longitude) : '');
  const [geofenceRadiusM, setGeofenceRadiusM] = useState(
    branch ? String(branch.geofenceRadiusM) : '120',
  );
  const [isMain, setIsMain] = useState(branch?.isMain ?? false);
  const [active, setActive] = useState(branch?.active ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const originalIsMain = branch?.isMain ?? false;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const normalizedCode = code.trim().toUpperCase();
    const lat = Number(latitude);
    const lng = Number(longitude);
    const radius = Number(geofenceRadiusM);
    if (!/^[A-Z0-9]{2,20}$/.test(normalizedCode)) {
      setError('El código debe tener entre 2 y 20 caracteres alfanuméricos.');
      return;
    }
    if (!name.trim() || !address.trim() || !phone.trim()) {
      setError('Completa nombre, dirección y teléfono.');
      return;
    }
    if (!latitude.trim() || !Number.isFinite(lat) || lat < -90 || lat > 90) {
      setError('La latitud debe ser un número entre -90 y 90.');
      return;
    }
    if (!longitude.trim() || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setError('La longitud debe ser un número entre -180 y 180.');
      return;
    }
    if (!Number.isInteger(radius) || radius < 10 || radius > 5000) {
      setError('El radio de geocerca debe ser un entero entre 10 y 5000 metros.');
      return;
    }
    if (isMain && !active) {
      setError('Una sucursal principal debe permanecer activa.');
      return;
    }
    if (originalIsMain && !isMain) {
      setError('No puedes quitar la marca de sucursal principal. Designa otra principal primero.');
      return;
    }

    setSubmitting(true);
    try {
      if (branch) {
        const payload: UpdateBranchInput = {
          code: normalizedCode,
          name: name.trim(),
          address: address.trim(),
          phone: phone.trim(),
          latitude: lat,
          longitude: lng,
          geofenceRadiusM: radius,
          isMain,
          active,
        };
        const result = await api.updateBranch(token, branch.id, payload);
        onSaved(result.branch, false);
      } else {
        const payload: CreateBranchInput = {
          code: normalizedCode,
          name: name.trim(),
          address: address.trim(),
          phone: phone.trim(),
          latitude: lat,
          longitude: lng,
          geofenceRadiusM: radius,
          isMain,
        };
        const result = await api.createBranch(token, payload);
        onSaved(result.branch, true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo guardar la sucursal.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={branch ? 'Editar sucursal' : 'Nueva sucursal'}
      subtitle={
        branch
          ? `${branch.code} · los cambios aplican a nuevos registros y asistencia.`
          : 'La sucursal principal debe estar activa y es única.'
      }
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="branch-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : branch ? 'Guardar cambios' : 'Crear sucursal'}
          </button>
        </>
      }
    >
      <form id="branch-form" className="form-stack" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <div className="form-section">
          <h3>Datos generales</h3>
          <div className="form-grid two">
            <div className="field">
              <label htmlFor="branch-code">Código *</label>
              <input
                id="branch-code"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                maxLength={20}
                placeholder="JINOTEGA"
                required
              />
              <span className="field-hint">2 a 20 caracteres alfanuméricos, único.</span>
            </div>
            <div className="field">
              <label htmlFor="branch-name">Nombre *</label>
              <input
                id="branch-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                placeholder="Sucursal Jinotega"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="branch-address">Dirección *</label>
              <input
                id="branch-address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                maxLength={200}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="branch-phone">Teléfono *</label>
              <input
                id="branch-phone"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={40}
                required
              />
            </div>
          </div>
        </div>
        <div className="form-section">
          <h3>Ubicación y geocerca</h3>
          <div className="form-grid two">
            <div className="field">
              <label htmlFor="branch-lat">Latitud *</label>
              <input
                id="branch-lat"
                inputMode="decimal"
                value={latitude}
                onChange={(event) => setLatitude(event.target.value)}
                placeholder="13.091900"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="branch-lng">Longitud *</label>
              <input
                id="branch-lng"
                inputMode="decimal"
                value={longitude}
                onChange={(event) => setLongitude(event.target.value)}
                placeholder="-86.000000"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="branch-radius">Radio de geocerca (m) *</label>
              <input
                id="branch-radius"
                type="number"
                min={10}
                max={5000}
                step={1}
                value={geofenceRadiusM}
                onChange={(event) => setGeofenceRadiusM(event.target.value)}
                required
              />
              <span className="field-hint">Entre 10 y 5000 metros. Recomendado 120 m.</span>
            </div>
          </div>
        </div>
        <div className="form-section">
          <h3>Estado</h3>
          <div className="form-grid two">
            <label className="checkbox-card">
              <input
                type="checkbox"
                checked={isMain}
                disabled={originalIsMain || (branch !== null && !active)}
                onChange={(event) => setIsMain(event.target.checked)}
              />
              <span>
                <strong>Sucursal principal</strong>
                <small>
                  {originalIsMain
                    ? 'La principal actual no puede desmarcarse ni desactivarse.'
                    : 'Al marcarla, se desmarca la principal anterior.'}
                </small>
              </span>
            </label>
            {branch && (
              <label className="checkbox-card">
                <input
                  type="checkbox"
                  checked={active}
                  disabled={originalIsMain}
                  onChange={(event) => {
                    setActive(event.target.checked);
                    if (!event.target.checked) setIsMain(false);
                  }}
                />
                <span>
                  <strong>Sucursal activa</strong>
                  <small>El histórico se conserva; no se puede eliminar una sucursal.</small>
                </span>
              </label>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}

interface UserFormModalProps {
  token: string;
  user: ManagedUser | null;
  currentUserId: string;
  activeBranches: BranchDetail[];
  onClose: () => void;
  onSaved: (user: ManagedUser, created: boolean) => void;
  onUnauthorized: () => void;
}

function UserFormModal({
  token,
  user,
  currentUserId,
  activeBranches,
  onClose,
  onSaved,
  onUnauthorized,
}: UserFormModalProps) {
  const [username, setUsername] = useState(user?.username ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [role, setRole] = useState(user?.role ?? 'CAJERO');
  const [password, setPassword] = useState('');
  const [branchIds, setBranchIds] = useState<string[]>(
    user ? user.branches.filter((branch) => branch.active).map((branch) => branch.id) : [],
  );
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSelf = user?.id === currentUserId;
  const inactiveBranches = user ? user.branches.filter((branch) => !branch.active) : [];

  function toggleBranch(id: string, checked: boolean) {
    setBranchIds((current) =>
      checked ? [...new Set([...current, id])] : current.filter((branchId) => branchId !== id),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!USERNAME_PATTERN.test(username.trim())) {
      setError('El usuario debe tener 3 a 40 caracteres (letras, números, punto, guion o guion bajo).');
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    if (!fullName.trim()) {
      setError('Ingresa el nombre completo.');
      return;
    }
    if (!ROLE_OPTIONS.includes(role)) {
      setError('Selecciona un rol válido.');
      return;
    }
    if (!user && (password.length < 12 || password.length > 200)) {
      setError('La contraseña debe tener entre 12 y 200 caracteres.');
      return;
    }
    if (branchIds.length === 0) {
      setError('Selecciona al menos una sucursal activa.');
      return;
    }

    setSubmitting(true);
    try {
      if (user) {
        const payload: UpdateUserInput = {
          username: username.trim(),
          email: email.trim(),
          fullName: fullName.trim(),
          role,
          branchIds,
          isActive,
        };
        const result = await api.updateUser(token, user.id, payload);
        onSaved(result.user, false);
      } else {
        const payload: CreateUserInput = {
          username: username.trim(),
          email: email.trim(),
          fullName: fullName.trim(),
          role,
          password,
          branchIds,
        };
        const result = await api.createUser(token, payload);
        onSaved(result.user, true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo guardar el usuario.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={user ? 'Editar usuario' : 'Nuevo usuario'}
      subtitle={
        user
          ? `${user.username} · el rol y las sucursales controlan el acceso.`
          : 'La contraseña debe tener al menos 12 caracteres.'
      }
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="user-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : user ? 'Guardar cambios' : 'Crear usuario'}
          </button>
        </>
      }
    >
      <form id="user-form" className="form-stack" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <div className="form-section">
          <h3>Identidad y acceso</h3>
          <div className="form-grid two">
            <div className="field">
              <label htmlFor="user-fullname">Nombre completo *</label>
              <input
                id="user-fullname"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                maxLength={160}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="user-username">Usuario *</label>
              <input
                id="user-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                maxLength={40}
                autoComplete="off"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="user-email">Correo electrónico *</label>
              <input
                id="user-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                autoComplete="off"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="user-role">Rol *</label>
              <select
                id="user-role"
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                {ROLE_OPTIONS.map((item) => (
                  <option key={item} value={item}>
                    {roleLabel(item)}
                  </option>
                ))}
              </select>
            </div>
            {!user && (
              <div className="field">
                <label htmlFor="user-password">Contraseña inicial *</label>
                <input
                  id="user-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={12}
                  maxLength={200}
                  autoComplete="new-password"
                  required
                />
                <span className="field-hint">Mínimo 12 caracteres. No se puede consultar después.</span>
              </div>
            )}
          </div>
        </div>
        <div className="form-section">
          <h3>Sucursales asignadas</h3>
          {inactiveBranches.length > 0 && (
            <p className="alert alert-warning">
              <Icon name="alert" size={16} />
              Tiene sucursales inactivas asignadas ({inactiveBranches.map((branch) => branch.code).join(', ')}).
              Al guardar se conservarán solo las sucursales activas seleccionadas.
            </p>
          )}
          {activeBranches.length === 0 ? (
            <p className="alert alert-warning">
              <Icon name="alert" size={16} />
              No hay sucursales activas disponibles. Crea o activa una sucursal primero.
            </p>
          ) : (
            <div className="settings-branch-grid">
              {activeBranches.map((branch) => (
                <label key={branch.id} className="checkbox-card compact">
                  <input
                    type="checkbox"
                    checked={branchIds.includes(branch.id)}
                    onChange={(event) => toggleBranch(branch.id, event.target.checked)}
                  />
                  <span>
                    <strong>
                      {branch.code} · {branch.name}
                    </strong>
                    <small>{branch.isMain ? 'Sucursal principal' : branch.address}</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          <span className="field-hint">
            Los usuarios ADMIN acceden a todas las sucursales activas; el resto solo a las asignadas.
          </span>
        </div>
        {user && (
          <div className="form-section">
            <h3>Estado de la cuenta</h3>
            <label className="checkbox-card">
              <input
                type="checkbox"
                checked={isActive}
                disabled={isSelf}
                onChange={(event) => setIsActive(event.target.checked)}
              />
              <span>
                <strong>Usuario activo</strong>
                <small>
                  {isSelf
                    ? 'No puedes desactivar tu propio usuario.'
                    : 'Al desactivarlo se bloquea el inicio de sesión y se conserva su histórico.'}
                </small>
              </span>
            </label>
          </div>
        )}
      </form>
    </Modal>
  );
}

interface ResetPasswordModalProps {
  token: string;
  user: ManagedUser;
  onClose: () => void;
  onSaved: (user: ManagedUser) => void;
  onUnauthorized: () => void;
}

function ResetPasswordModal({
  token,
  user,
  onClose,
  onSaved,
  onUnauthorized,
}: ResetPasswordModalProps) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password.length < 12 || password.length > 200) {
      setError('La contraseña debe tener entre 12 y 200 caracteres.');
      return;
    }
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setSubmitting(true);
    try {
      await api.resetUserPassword(token, user.id, password);
      onSaved(user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo restablecer la contraseña.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Restablecer contraseña"
      subtitle={`${user.fullName} · ${user.username}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="reset-password-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : 'Restablecer contraseña'}
          </button>
        </>
      }
    >
      <form id="reset-password-form" className="form-stack" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <div className="field">
          <label htmlFor="reset-password">Nueva contraseña *</label>
          <input
            id="reset-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={12}
            maxLength={200}
            autoComplete="new-password"
            required
          />
          <span className="field-hint">
            Mínimo 12 caracteres. Al restablecerla se cierran todas las sesiones activas del usuario.
          </span>
        </div>
        <div className="field">
          <label htmlFor="reset-confirm">Confirmar contraseña *</label>
          <input
            id="reset-confirm"
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            minLength={12}
            maxLength={200}
            autoComplete="new-password"
            required
          />
        </div>
      </form>
    </Modal>
  );
}
