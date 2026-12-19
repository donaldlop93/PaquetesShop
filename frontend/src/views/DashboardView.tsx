import { useEffect, useState } from 'react';
import { api, ApiError, type AuthUser, type Branch, type Shipment } from '../api';
import { Icon, type IconName } from '../components/Icon';
import { StatusBadge } from '../components/StatusBadge';
import { describeError, formatDate, formatMoney, MODALITY_LABELS, ROLE_LABELS } from '../lib/format';

interface DashboardViewProps {
  token: string;
  user: AuthUser;
  branchId: string;
  branches: Branch[];
  onNavigate: (view: 'customers' | 'shipments' | 'cash' | 'payments' | 'accounting') => void;
  onUnauthorized: () => void;
}

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
};

export function DashboardView({
  token,
  user,
  branchId,
  branches,
  onNavigate,
  onUnauthorized,
}: DashboardViewProps) {
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [shipmentTotal, setShipmentTotal] = useState(0);
  const [customerCount, setCustomerCount] = useState(0);
  const [tariffCount, setTariffCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const branch = branches.find((item) => item.id === branchId);
  const canOperateCash = user.role === 'ADMIN' || user.role === 'CAJERO';
  const canViewAccounting = user.role === 'ADMIN' || user.role === 'CONTADOR';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.listShipments(token, { branchId, limit: 5, page: 1 }),
      api.listCustomers(token),
      api.listTariffs(token),
    ])
      .then(([shipmentResult, customerResult, tariffResult]) => {
        if (!active) return;
        setShipments(shipmentResult.shipments);
        setShipmentTotal(shipmentResult.pagination.total);
        setCustomerCount(customerResult.total);
        setTariffCount(tariffResult.tariffs.length);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(describeError(err, ERROR_MESSAGES, 'No se pudo cargar el resumen.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, branchId, onUnauthorized]);

  const stats: Array<{ label: string; value: string; hint: string; icon: IconName; tone: string }> = [
    {
      label: 'Guías en sucursal',
      value: loading ? '—' : String(shipmentTotal),
      hint: branch ? `${branch.code} · ${branch.name}` : 'Sucursal activa',
      icon: 'package',
      tone: 'navy',
    },
    {
      label: 'Clientes registrados',
      value: loading ? '—' : String(customerCount),
      hint: 'Base global de clientes',
      icon: 'users',
      tone: 'orange',
    },
    {
      label: 'Tarifas activas',
      value: loading ? '—' : String(tariffCount),
      hint: 'Aéreas, marítimas y nacionales',
      icon: 'scale',
      tone: 'teal',
    },
    {
      label: 'Sucursal de trabajo',
      value: branch?.code ?? '—',
      hint: 'Cambia de sucursal desde la barra superior',
      icon: 'mapPin',
      tone: 'blue',
    },
  ];

  return (
    <div className="view-stack">
      <section className="hero-panel">
        <div className="hero-panel-copy">
          <p className="eyebrow light">Panel de control</p>
          <h1>Buenos días, {user.fullName.split(' ')[0]}.</h1>
          <p>
            Estás operando como <strong>{ROLE_LABELS[user.role] ?? user.role}</strong> en{' '}
            <strong>{branch?.name ?? 'tu sucursal'}</strong>. Revisa el pulso de la operación y
            continúa donde la dejaste.
          </p>
        </div>
        <div className="hero-panel-actions">
          <button type="button" className="btn btn-accent" onClick={() => onNavigate('shipments')}>
            <Icon name="plus" size={18} />
            Nueva guía
          </button>
          <button type="button" className="btn btn-ghost-light" onClick={() => onNavigate('customers')}>
            <Icon name="users" size={18} />
            Nuevo cliente
          </button>
        </div>
      </section>

      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}

      <section className="stat-grid">
        {stats.map((stat) => (
          <article key={stat.label} className="stat-card">
            <span className={`stat-icon tone-${stat.tone}`}>
              <Icon name={stat.icon} size={22} />
            </span>
            <div>
              <p className="stat-label">{stat.label}</p>
              <p className="stat-value">{stat.value}</p>
              <p className="stat-hint">{stat.hint}</p>
            </div>
          </article>
        ))}
      </section>

      <div className="dashboard-grid">
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Guías recientes</h2>
              <p className="muted">Últimos paquetes registrados o actualizados en la sucursal.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('shipments')}>
              Ver todas
              <Icon name="arrowRight" size={16} />
            </button>
          </header>
          {loading ? (
            <div className="loading-block">Cargando guías recientes…</div>
          ) : shipments.length === 0 ? (
            <div className="empty-state compact">
              <span className="empty-icon">
                <Icon name="package" size={26} />
              </span>
              <h3>Aún no hay guías en esta sucursal</h3>
              <p>Crea la primera guía o importa el manifiesto de bodega.</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('shipments')}>
                Ir a Guías
              </button>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Guía</th>
                    <th>Ruta</th>
                    <th>Peso</th>
                    <th>Total</th>
                    <th>Estado</th>
                    <th>Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {shipments.map((shipment) => (
                    <tr key={shipment.id}>
                      <td>
                        <strong className="mono">{shipment.trackingCode}</strong>
                        {shipment.warehouseReceipt && (
                          <span className="cell-sub">WR {shipment.warehouseReceipt.number}</span>
                        )}
                      </td>
                      <td>{MODALITY_LABELS[shipment.modality] ?? shipment.modality}</td>
                      <td>{Number(shipment.declaredWeightLb).toFixed(2)} lb</td>
                      <td className="tabular">{formatMoney(shipment.totalBaseNio, 'NIO')}</td>
                      <td>
                        <StatusBadge status={shipment.status} />
                      </td>
                      <td>{formatDate(shipment.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel quick-panel">
          <header className="panel-header">
            <div>
              <h2>Accesos rápidos</h2>
              <p className="muted">Módulos disponibles en esta entrega.</p>
            </div>
          </header>
          <div className="quick-list">
            <button type="button" className="quick-action" onClick={() => onNavigate('customers')}>
              <span className="stat-icon tone-orange">
                <Icon name="users" size={20} />
              </span>
              <span>
                <strong>Clientes</strong>
                <small>Buscar, registrar y actualizar datos fiscales y de crédito.</small>
              </span>
              <Icon name="chevronRight" size={16} />
            </button>
            <button type="button" className="quick-action" onClick={() => onNavigate('shipments')}>
              <span className="stat-icon tone-navy">
                <Icon name="package" size={20} />
              </span>
              <span>
                <strong>Guías</strong>
                <small>Cotizar, crear, consultar, anular e importar manifiestos CSV.</small>
              </span>
              <Icon name="chevronRight" size={16} />
            </button>
            {canOperateCash && (
              <button type="button" className="quick-action" onClick={() => onNavigate('cash')}>
                <span className="stat-icon tone-teal">
                  <Icon name="cash" size={20} />
                </span>
                <span>
                  <strong>Caja</strong>
                  <small>Abrir turno, arqueo ciego y cierre de gaveta NIO/USD.</small>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            )}
            {canOperateCash && (
              <button type="button" className="quick-action" onClick={() => onNavigate('payments')}>
                <span className="stat-icon tone-blue">
                  <Icon name="receipt" size={20} />
                </span>
                <span>
                  <strong>Pagos</strong>
                  <small>Cobros mixtos, crédito CxC, cuentas por cobrar e historial.</small>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            )}
            {canViewAccounting && (
              <button type="button" className="quick-action" onClick={() => onNavigate('accounting')}>
                <span className="stat-icon tone-navy">
                  <Icon name="chart" size={20} />
                </span>
                <span>
                  <strong>Contabilidad</strong>
                  <small>Tasa Soft-Guard, asientos manuales inmutables y catálogo NIIF.</small>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            )}
          </div>
          <div className="next-modules">
            <p className="eyebrow">Próximos módulos</p>
            <div className="chip-row">
              <span className="chip">Contabilidad</span>
              <span className="chip">Entregas</span>
              <span className="chip">Reportes</span>
              <span className="chip">Configuración</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
