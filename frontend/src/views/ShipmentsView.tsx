import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type Customer,
  type Pagination,
  type Shipment,
  type Tariff,
} from '../api';
import { BatchDeliverModal } from '../components/BatchDeliverModal';
import { CsvImportModal } from '../components/CsvImportModal';
import { Icon } from '../components/Icon';
import { ShipmentDetailModal } from '../components/ShipmentDetailModal';
import { ShipmentFormModal } from '../components/ShipmentFormModal';
import { StatusBadge } from '../components/StatusBadge';
import {
  canCancelShipments,
  describeError,
  formatDate,
  formatMoney,
  MODALITY_LABELS,
  SHIPMENT_STATUS_LABELS,
} from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  VALIDATION_ERROR: 'Revisa los filtros de búsqueda.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

interface ShipmentsViewProps {
  token: string;
  role: string;
  branchId: string;
  onUnauthorized: () => void;
}

export function ShipmentsView({ token, role, branchId, onUnauthorized }: ShipmentsViewProps) {
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 20, total: 0, pages: 1 });
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBatch, setShowBatch] = useState(false);

  const canCreate = ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA'].includes(role);
  const canCancel = canCancelShipments(role);
  const canBatch = ['ADMIN', 'CAJERO'].includes(role);
  const selectedShipments = useMemo(
    () => shipments.filter((shipment) => selectedIds.includes(shipment.id)),
    [shipments, selectedIds],
  );
  const selectedCustomerIds = useMemo(
    () => new Set(selectedShipments.map((shipment) => shipment.customerId).filter(Boolean)),
    [selectedShipments],
  );
  const batchCustomerId = selectedCustomerIds.size === 1 ? [...selectedCustomerIds][0] ?? null : null;
  const batchCustomerName = batchCustomerId
    ? customers.find((customer) => customer.id === batchCustomerId)?.fullName ?? 'Cliente registrado'
    : '';

  const customerMap = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.fullName])),
    [customers],
  );
  const shipmentsRequestId = useRef(0);

  const loadShipments = useCallback(async () => {
    const requestId = ++shipmentsRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.listShipments(token, {
        branchId,
        search: appliedSearch || undefined,
        status: status || undefined,
        page,
        limit: 20,
      });
      if (requestId !== shipmentsRequestId.current) return;
      setShipments(result.shipments);
      setPagination(result.pagination);
    } catch (err) {
      if (requestId !== shipmentsRequestId.current) return;
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar las guías.'));
    } finally {
      if (requestId === shipmentsRequestId.current) setLoading(false);
    }
  }, [token, branchId, appliedSearch, status, page, onUnauthorized]);

  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [branchId, appliedSearch, status]);

  useEffect(() => {
    void loadShipments();
  }, [loadShipments]);

  useEffect(() => {
    let active = true;
    setCatalogError(null);
    Promise.all([api.listCustomers(token), api.listTariffs(token)])
      .then(([customerResult, tariffResult]) => {
        if (!active) return;
        setCustomers(customerResult.customers);
        setTariffs(tariffResult.tariffs);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setCatalogError('No se pudieron cargar clientes o tarifas para el formulario. Recarga la página.');
      });
    return () => {
      active = false;
    };
  }, [token, onUnauthorized]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(search.trim());
  }

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 4500);
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Operación de paquetería</p>
          <h1>Guías</h1>
          <p className="muted">
            Cotiza, registra y da seguimiento a los paquetes de la sucursal activa.
          </p>
        </div>
        {canCreate && (
          <div className="header-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setShowImport(true)}>
              <Icon name="upload" size={18} />
              Importar CSV
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
              <Icon name="plus" size={18} />
              Nueva guía
            </button>
          </div>
        )}
      </header>

      {notice && (
        <p className="alert alert-success" role="status">
          <Icon name="check" size={16} />
          {notice}
        </p>
      )}
      {catalogError && (
        <p className="alert alert-warning" role="alert">
          <Icon name="alert" size={16} />
          {catalogError}
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}

      <section className="panel">
        <div className="toolbar">
          <form className="search-form" onSubmit={handleSearch}>
            <span className="search-icon">
              <Icon name="search" size={17} />
            </span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por guía, WR, tracking, cliente o descripción…"
              aria-label="Buscar guías"
            />
            <button type="submit" className="btn btn-secondary btn-sm">
              Buscar
            </button>
            {appliedSearch && (
              <button
                type="button"
                className="btn btn-link btn-sm"
                onClick={() => {
                  setSearch('');
                  setAppliedSearch('');
                  setPage(1);
                }}
              >
                Limpiar
              </button>
            )}
          </form>
          <div className="toolbar-filters">
            <select
              aria-label="Filtrar por estado"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos los estados</option>
              {Object.entries(SHIPMENT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-button bordered"
              onClick={() => void loadShipments()}
              aria-label="Actualizar guías"
              title="Actualizar"
            >
              <Icon name="refresh" size={17} />
            </button>
          </div>
        </div>

        {canBatch && selectedShipments.length > 0 && (
          <div className="batch-bar">
            <span>
              {selectedShipments.length} guía(s) seleccionada(s)
              {selectedCustomerIds.size > 1
                ? ' · mezcla de clientes (bloqueado)'
                : batchCustomerId
                  ? ` · ${batchCustomerName}`
                  : ''}
            </span>
            <div className="inline-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedIds([])}>Limpiar</button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!batchCustomerId}
                onClick={() => setShowBatch(true)}
              >
                Entregar lote en mostrador
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="loading-block">Cargando guías…</div>
        ) : shipments.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon">
              <Icon name="package" size={28} />
            </span>
            <h3>{appliedSearch || status ? 'Sin guías para estos filtros' : 'Todavía no hay guías en la sucursal'}</h3>
            <p>
              {appliedSearch || status
                ? 'Ajusta la búsqueda o el estado seleccionado.'
                : 'Crea una guía nueva o importa el manifiesto CSV de bodega.'}
            </p>
            {canCreate && !appliedSearch && !status && (
              <div className="inline-actions center">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>
                  <Icon name="plus" size={16} />
                  Nueva guía
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowImport(true)}>
                  <Icon name="upload" size={16} />
                  Importar CSV
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    {canBatch && <th aria-label="Seleccionar" />}
                    <th>Guía</th>
                    <th>Cliente</th>
                    <th>Ruta y peso</th>
                    <th>Total / Saldo</th>
                    <th>Estado</th>
                    <th>Registro</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {shipments.map((shipment) => {
                    const balance = Number(shipment.totalBaseNio) - Number(shipment.paidBaseNio);
                    return (
                      <tr key={shipment.id} className="clickable-row" onClick={() => setDetailId(shipment.id)}>
                        {canBatch && (
                          <td onClick={(event) => event.stopPropagation()}>
                            {shipment.status === 'EN_BODEGA_JINOTEGA' && shipment.customerId && (
                              <input
                                type="checkbox"
                                aria-label={`Seleccionar ${shipment.trackingCode}`}
                                checked={selectedIds.includes(shipment.id)}
                                onChange={(event) => {
                                  setSelectedIds((current) =>
                                    event.target.checked ? [...current, shipment.id] : current.filter((id) => id !== shipment.id),
                                  );
                                }}
                              />
                            )}
                          </td>
                        )}
                        <td>
                          <strong className="mono">{shipment.trackingCode}</strong>
                          <span className="cell-sub">
                            {shipment.warehouseReceipt ? `WR ${shipment.warehouseReceipt.number}` : 'Sin WR'}
                            {shipment.carrierTracking ? ` · ${shipment.carrierTracking}` : ''}
                          </span>
                        </td>
                        <td>
                          <span>
                            {shipment.customerId
                              ? customerMap.get(shipment.customerId) ?? 'Cliente registrado'
                              : 'Público general'}
                          </span>
                        </td>
                        <td>
                          <span>{MODALITY_LABELS[shipment.modality] ?? shipment.modality}</span>
                          <span className="cell-sub">
                            {Number(shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(2)} lb
                          </span>
                        </td>
                        <td>
                          <strong className="tabular">{formatMoney(shipment.totalBaseNio, 'NIO')}</strong>
                          <span className={`cell-sub ${balance > 0 ? 'text-warn' : ''}`}>
                            {balance > 0 ? `Saldo ${formatMoney(balance, 'NIO')}` : 'Sin saldo'}
                          </span>
                        </td>
                        <td>
                          <StatusBadge status={shipment.status} />
                        </td>
                        <td>{formatDate(shipment.createdAt)}</td>
                        <td className="cell-actions">
                          <button
                            type="button"
                            className="icon-button bordered"
                            aria-label={`Ver detalle de ${shipment.trackingCode}`}
                            title="Ver detalle"
                            onClick={(event) => {
                              event.stopPropagation();
                              setDetailId(shipment.id);
                            }}
                          >
                            <Icon name="arrowRight" size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <footer className="table-footer pagination">
              <span>
                {pagination.total} {pagination.total === 1 ? 'guía' : 'guías'} · Página {pagination.page} de{' '}
                {Math.max(1, pagination.pages)}
              </span>
              <div className="pagination-buttons">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  <Icon name="chevronLeft" size={16} />
                  Anterior
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pagination.page >= pagination.pages || loading}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Siguiente
                  <Icon name="chevronRight" size={16} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>

      {showCreate && (
        <ShipmentFormModal
          token={token}
          branchId={branchId}
          customers={customers}
          tariffs={tariffs}
          onClose={() => setShowCreate(false)}
          onCreated={(shipment) => {
            setShowCreate(false);
            flash(`Guía ${shipment.trackingCode} creada correctamente.`);
            void loadShipments();
            setDetailId(shipment.id);
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {showImport && (
        <CsvImportModal
          token={token}
          branchId={branchId}
          onClose={() => setShowImport(false)}
          onImported={(result) => {
            flash(
              result.summary.errores > 0
                ? `Manifiesto procesado con ${result.summary.errores} errores. Revisa el detalle por fila.`
                : 'Manifiesto importado. Las guías y conciliaciones se actualizaron.',
            );
            void loadShipments();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {showBatch && batchCustomerId && (
        <BatchDeliverModal
          token={token}
          branchId={branchId}
          customerId={batchCustomerId}
          customerName={batchCustomerName}
          shipments={selectedShipments}
          onClose={() => setShowBatch(false)}
          onDone={(receiptNumber) => {
            setShowBatch(false);
            setSelectedIds([]);
            flash(`Lote entregado. Comprobante consolidado ${receiptNumber}.`);
            void loadShipments();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {detailId && (
        <ShipmentDetailModal
          token={token}
          shipmentId={detailId}
          customers={customerMap}
          canCancel={canCancel}
          onClose={() => setDetailId(null)}
          onCancelled={(shipment) => {
            flash(`Guía ${shipment.trackingCode} anulada.`);
            void loadShipments();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
