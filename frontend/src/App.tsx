import { useCallback, useMemo, useState } from 'react';
import { api, ApiError, type Branch, type LoginResponse } from './api';
import { Icon, type IconName } from './components/Icon';
import { ROLE_LABELS } from './lib/format';
import { LoginPage } from './pages';
import { PublicReceiptPage, PublicTrackingPage } from './pages-public';
import { PublicLockerPage, PublicWebsitePage } from './pages-website';
import { AccountingView } from './views/AccountingView';
import { CashView } from './views/CashView';
import { CodSettlementsView } from './views/CodSettlementsView';
import { CustomersView } from './views/CustomersView';
import { DeliveriesView } from './views/DeliveriesView';
import { DashboardView } from './views/DashboardView';
import { ExpensesView } from './views/ExpensesView';
import { HrView } from './views/HrView';
import { PaymentsView } from './views/PaymentsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { ShipmentsView } from './views/ShipmentsView';

type ViewId = 'dashboard' | 'customers' | 'shipments' | 'deliveries' | 'cash' | 'payments' | 'cod' | 'accounting' | 'reports' | 'expenses' | 'hr' | 'settings';

interface NavItem {
  id: ViewId;
  label: string;
  icon: IconName;
  roles: string[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Panel', icon: 'dashboard', roles: ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'] },
  { id: 'customers', label: 'Clientes', icon: 'users', roles: ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'] },
  { id: 'shipments', label: 'Guías', icon: 'package', roles: ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'] },
  { id: 'deliveries', label: 'Entregas', icon: 'truck', roles: ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR'] },
  { id: 'cash', label: 'Caja', icon: 'cash', roles: ['ADMIN', 'CAJERO'] },
  { id: 'payments', label: 'Pagos', icon: 'receipt', roles: ['ADMIN', 'CAJERO'] },
  { id: 'cod', label: 'Liquidaciones COD', icon: 'receipt', roles: ['ADMIN', 'CAJERO', 'CONTADOR'] },
  { id: 'accounting', label: 'Contabilidad', icon: 'chart', roles: ['ADMIN', 'CONTADOR'] },
  { id: 'reports', label: 'Reportes', icon: 'chart', roles: ['ADMIN', 'CONTADOR'] },
  { id: 'expenses', label: 'Gastos', icon: 'receipt', roles: ['ADMIN', 'CAJERO', 'CONTADOR'] },
  { id: 'hr', label: 'RRHH', icon: 'calendar', roles: ['ADMIN', 'CONTADOR', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR'] },
  { id: 'settings', label: 'Configuración', icon: 'settings', roles: ['ADMIN'] },
];

const VIEW_TITLES: Record<ViewId, { title: string; subtitle: string }> = {
  dashboard: { title: 'Panel', subtitle: 'Resumen operativo de la sucursal' },
  customers: { title: 'Clientes', subtitle: 'Cartera global y datos de contacto' },
  shipments: { title: 'Guías', subtitle: 'Registro y seguimiento de paquetes' },
  deliveries: { title: 'Entregas', subtitle: 'Rutas, entregas y cobros en calle' },
  cash: { title: 'Caja', subtitle: 'Sesiones, arqueo ciego y gastos' },
  payments: { title: 'Pagos', subtitle: 'Cobros mixtos, crédito y recibos' },
  cod: { title: 'Liquidaciones COD', subtitle: 'Recaudo COD pendiente y pagos a comercios' },
  accounting: { title: 'Contabilidad', subtitle: 'Asientos, tasas y reportes' },
  reports: { title: 'Reportes', subtitle: 'Estados financieros y antigüedad de saldos' },
  expenses: { title: 'Gastos', subtitle: 'Gastos operativos, sobrantes y CxC empleados' },
  hr: { title: 'RRHH', subtitle: 'Asistencia GPS, permisos y prestaciones MITRAB' },
  settings: { title: 'Configuración', subtitle: 'Sucursales, usuarios y reglas' },
};

export function App() {
  const [session, setSession] = useState<LoginResponse | null>(null);
  const [activeBranchId, setActiveBranchId] = useState('');
  const [view, setView] = useState<ViewId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogin = (next: LoginResponse) => {
    setSession(next);
    const main = next.branches.find((branch) => branch.isMain) ?? next.branches[0];
    setActiveBranchId(main?.id ?? '');
    setView(next.user.role === 'REPARTIDOR' ? 'deliveries' : 'dashboard');
  };

  const handleUnauthorized = useCallback(() => {
    setSession(null);
    setActiveBranchId('');
    setView('dashboard');
  }, []);

  const handleLogout = () => {
    handleUnauthorized();
  };

  const handleBranchesChanged = useCallback(async () => {
    if (!session) return;
    try {
      const result = await api.me(session.token);
      setSession((previous) =>
        previous ? { ...previous, user: result.user, branches: result.branches } : previous,
      );
      setView((current) => {
        const allowed = NAV_ITEMS.find((item) => item.id === current)?.roles.includes(result.user.role);
        if (allowed) return current;
        return result.user.role === 'REPARTIDOR' ? 'deliveries' : 'dashboard';
      });
      setActiveBranchId((current) => {
        if (result.branches.some((branch) => branch.id === current)) return current;
        const main = result.branches.find((branch) => branch.isMain) ?? result.branches[0];
        return main?.id ?? '';
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleUnauthorized();
    }
  }, [session, handleUnauthorized]);

  const allowedNav = useMemo(
    () => (session ? NAV_ITEMS.filter((item) => item.roles.includes(session.user.role)) : []),
    [session],
  );

  const pathname = window.location.pathname;
  if (pathname === '/' || pathname.startsWith('/sitio')) {
    return <PublicWebsitePage />;
  }
  if (pathname.startsWith('/registro-casillero')) {
    return <PublicLockerPage />;
  }
  if (pathname.startsWith('/rastreo')) {
    return <PublicTrackingPage />;
  }
  if (window.location.pathname.startsWith('/recibo/')) {
    const token = decodeURIComponent(window.location.pathname.slice('/recibo/'.length).split('/')[0] ?? '');
    return <PublicReceiptPage token={token} />;
  }

  if (!session) {
    return <LoginPage onLogin={handleLogin} />;
  }

  const currentBranch: Branch | undefined = session.branches.find((branch) => branch.id === activeBranchId);
  const title = VIEW_TITLES[view];

  function navigate(next: ViewId) {
    setView(next);
    setSidebarOpen(false);
  }

  return (
    <div className="app-shell">
      <div
        className={`sidebar-overlay ${sidebarOpen ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
        role="presentation"
      />
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand-lockup light">
          <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" className="brand-logo" />
          <div>
            <strong>Paquetes Jinotega</strong>
            <span>Operación integral</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navegación principal">
          <p className="sidebar-section-label">Operación</p>
          {allowedNav.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${view === item.id ? 'active' : ''}`}
              onClick={() => navigate(item.id)}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-card">
            <span className="avatar">{session.user.fullName.slice(0, 2).toUpperCase()}</span>
            <div>
              <strong>{session.user.fullName}</strong>
              <span>{ROLE_LABELS[session.user.role] ?? session.user.role}</span>
            </div>
          </div>
          <p className="sidebar-branch">
            <Icon name="mapPin" size={14} />
            {currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'Sin sucursal'}
          </p>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button mobile-menu"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
            >
              <Icon name="menu" size={20} />
            </button>
            <div>
              <h2>{title.title}</h2>
              <p>{title.subtitle}</p>
            </div>
          </div>
          <div className="topbar-right">
            <label className="branch-select" title="Sucursal activa">
              <Icon name="mapPin" size={16} />
              <select
                aria-label="Sucursal activa"
                value={activeBranchId}
                onChange={(event) => setActiveBranchId(event.target.value)}
              >
                {session.branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.code} · {branch.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="role-pill">{ROLE_LABELS[session.user.role] ?? session.user.role}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm logout-button"
              onClick={handleLogout}
              title="Cerrar sesión"
            >
              <Icon name="logout" size={16} />
              <span>Salir</span>
            </button>
          </div>
        </header>

        <main className="content">
          {view === 'dashboard' && (
            <DashboardView
              token={session.token}
              user={session.user}
              branchId={activeBranchId}
              branches={session.branches}
              onNavigate={(next) => navigate(next)}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'customers' && (
            <CustomersView token={session.token} role={session.user.role} onUnauthorized={handleUnauthorized} />
          )}
          {view === 'shipments' && (
            <ShipmentsView
              token={session.token}
              role={session.user.role}
              branchId={activeBranchId}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'cash' && (session.user.role === 'ADMIN' || session.user.role === 'CAJERO') && (
            <CashView
              token={session.token}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'payments' && (session.user.role === 'ADMIN' || session.user.role === 'CAJERO') && (
            <PaymentsView
              token={session.token}
              role={session.user.role}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
              onNavigateCash={() => navigate('cash')}
            />
          )}
          {view === 'deliveries' && ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR'].includes(session.user.role) && (
            <DeliveriesView token={session.token} role={session.user.role} branchId={activeBranchId} onUnauthorized={handleUnauthorized} />
          )}
          {view === 'cod' && ['ADMIN', 'CAJERO', 'CONTADOR'].includes(session.user.role) && (
            <CodSettlementsView
              token={session.token}
              role={session.user.role}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'accounting' && (session.user.role === 'ADMIN' || session.user.role === 'CONTADOR') && (
            <AccountingView
              token={session.token}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'reports' && ['ADMIN', 'CONTADOR'].includes(session.user.role) && (
            <ReportsView
              token={session.token}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'expenses' && ['ADMIN', 'CAJERO', 'CONTADOR'].includes(session.user.role) && (
            <ExpensesView
              token={session.token}
              role={session.user.role}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'hr' && (
            <HrView
              token={session.token}
              role={session.user.role}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              currentEmployeeId={session.user.employeeId ?? null}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {view === 'settings' && session.user.role === 'ADMIN' && (
            <SettingsView
              token={session.token}
              currentUserId={session.user.id}
              onUnauthorized={handleUnauthorized}
              onBranchesChanged={handleBranchesChanged}
            />
          )}
        </main>
      </div>
    </div>
  );
}

