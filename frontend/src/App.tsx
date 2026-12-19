import { useCallback, useMemo, useState } from 'react';
import { type Branch, type LoginResponse } from './api';
import { Icon, type IconName } from './components/Icon';
import { ROLE_LABELS } from './lib/format';
import { LoginPage } from './pages';
import { AccountingView } from './views/AccountingView';
import { CashView } from './views/CashView';
import { ComingSoonView } from './views/ComingSoonView';
import { CustomersView } from './views/CustomersView';
import { DashboardView } from './views/DashboardView';
import { PaymentsView } from './views/PaymentsView';
import { ShipmentsView } from './views/ShipmentsView';

type ViewId = 'dashboard' | 'customers' | 'shipments' | 'deliveries' | 'cash' | 'payments' | 'accounting' | 'settings';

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
  { id: 'deliveries', label: 'Entregas', icon: 'truck', roles: ['REPARTIDOR'] },
  { id: 'cash', label: 'Caja', icon: 'cash', roles: ['ADMIN', 'CAJERO'] },
  { id: 'payments', label: 'Pagos', icon: 'receipt', roles: ['ADMIN', 'CAJERO'] },
  { id: 'accounting', label: 'Contabilidad', icon: 'chart', roles: ['ADMIN', 'CONTADOR'] },
  { id: 'settings', label: 'Configuración', icon: 'settings', roles: ['ADMIN'] },
];

const VIEW_TITLES: Record<ViewId, { title: string; subtitle: string }> = {
  dashboard: { title: 'Panel', subtitle: 'Resumen operativo de la sucursal' },
  customers: { title: 'Clientes', subtitle: 'Cartera global y datos de contacto' },
  shipments: { title: 'Guías', subtitle: 'Registro y seguimiento de paquetes' },
  deliveries: { title: 'Entregas', subtitle: 'Rutas, entregas y cobros en calle' },
  cash: { title: 'Caja', subtitle: 'Sesiones, arqueo ciego y gastos' },
  payments: { title: 'Pagos', subtitle: 'Cobros mixtos, crédito y recibos' },
  accounting: { title: 'Contabilidad', subtitle: 'Asientos, tasas y reportes' },
  settings: { title: 'Configuración', subtitle: 'Sucursales, usuarios y reglas' },
};

const COMING_SOON: Record<
  'deliveries' | 'accounting' | 'settings',
  { icon: IconName; title: string; description: string; features: string[] }
> = {
  deliveries: {
    icon: 'truck',
    title: 'Entregas',
    description: 'Ruta de reparto por sucursal con cobro en calle, intentos y sincronización offline.',
    features: [
      'Rutas asignadas en orden de parada',
      'Dos intentos de entrega incluidos',
      'Cobro offline con efectivo o prepago',
      'Cierre de ruta conciliado con caja',
    ],
  },
  accounting: {
    icon: 'chart',
    title: 'Contabilidad',
    description: 'Asientos inmutables, tasas de cambio Soft-Guard y reportes financieros.',
    features: [
      'Registro y reversión de asientos manuales',
      'Tasa oficial BCN con alerta de tasa desactualizada',
      'Períodos cerrados bloqueados por base de datos',
      'Balance de comprobación por sucursal',
    ],
  },
  settings: {
    icon: 'settings',
    title: 'Configuración',
    description: 'Administración de sucursales, usuarios, tarifas y reglas de descuento.',
    features: [
      'Sucursales con geocerca y coordenadas',
      'Usuarios y roles con acceso por sucursal',
      'Tarifas y reglas de descuento',
      'Catálogo de cuentas NIIF',
    ],
  },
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

  const allowedNav = useMemo(
    () => (session ? NAV_ITEMS.filter((item) => item.roles.includes(session.user.role)) : []),
    [session],
  );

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
          <span className="brand-mark">PJ</span>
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
              {['deliveries', 'accounting', 'settings'].includes(item.id) && (
                <span className="nav-soon">Pronto</span>
              )}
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
          {view === 'accounting' && (session.user.role === 'ADMIN' || session.user.role === 'CONTADOR') && (
            <AccountingView
              token={session.token}
              branchId={activeBranchId}
              branchName={currentBranch ? `${currentBranch.code} · ${currentBranch.name}` : 'la sucursal'}
              onUnauthorized={handleUnauthorized}
            />
          )}
          {(view === 'deliveries' || view === 'settings') && <ComingSoonView {...COMING_SOON[view]} />}
        </main>
      </div>
    </div>
  );
}
