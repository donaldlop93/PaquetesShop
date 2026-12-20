import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  ApiError,
  type DeliveryCourier,
  type DeliveryRun,
  type DeliveryStop,
  type DeliveryZone,
  type ErrandType,
  type GeneralErrand,
  type Shipment,
} from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { ProvisionalReceipt } from '../components/ProvisionalReceipt';
import { codDueForStop } from '../lib/cod';
import {
  describeError,
  errandStatusLabel,
  errandStatusTone,
  errandTypeLabel,
  formatDateTime,
  formatMoney,
} from '../lib/format';
import {
  createIndexedDbOfflineStore,
  enqueueOfflineDelivery,
  isOfflineMethodAllowed,
  syncOfflineDeliveries,
  type OfflineDeliveryEntry,
  type OfflineQueueStore,
} from '../lib/offline-queue';

interface DeliveriesViewProps {
  token: string;
  role: string;
  branchId: string;
  onUnauthorized: () => void;
}

function describeErrorMessage(err: unknown) { return describeError(err, {}, 'No se pudo completar la operaci?n.'); }

function stopBadge(outcome: string) {
  if (outcome === 'DELIVERED') return 'success';
  if (outcome === 'FAILED_ATTEMPT') return 'warning';
  return 'neutral';
}

function runStatusLabel(status: string) {
  if (status === 'IN_PROGRESS') return 'En curso';
  if (status === 'SETTLED') return 'Liquidada';
  if (status === 'CANCELLED') return 'Cancelada';
  return status;
}

function runStatusTone(status: string) {
  if (status === 'SETTLED') return 'success';
  if (status === 'CANCELLED') return 'danger';
  return 'info';
}

function stopOutcomeLabel(outcome: string) {
  if (outcome === 'DELIVERED') return 'Entregado';
  if (outcome === 'FAILED_ATTEMPT') return 'Intento fallido';
  return 'Pendiente';
}

function dueForStop(stop: DeliveryStop): number {
  return codDueForStop(stop.shipment, stop.deliveryFeeNio);
}

export function DeliveriesView({ token, role, branchId, onUnauthorized }: DeliveriesViewProps) {
  const isRepartidor = role === 'REPARTIDOR';
  const isAdmin = role === 'ADMIN';
  const canDispatch = ['ADMIN', 'CAJERO', 'OPERADOR_BODEGA'].includes(role);
  const canSettle = ['ADMIN', 'CAJERO'].includes(role);
  const canCreateErrand = ['ADMIN', 'CAJERO'].includes(role);
  const canCompleteErrand = ['ADMIN', 'CAJERO', 'REPARTIDOR'].includes(role);
  const [tab, setTab] = useState<'routes' | 'zones' | 'errands'>('routes');
  const [runs, setRuns] = useState<DeliveryRun[]>([]);
  const [errands, setErrands] = useState<GeneralErrand[]>([]);
  const [errandCreateOpen, setErrandCreateOpen] = useState(false);
  const [completeErrand, setCompleteErrand] = useState<GeneralErrand | null>(null);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [couriers, setCouriers] = useState<DeliveryCourier[]>([]);
  const [eligible, setEligible] = useState<Shipment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [completeStop, setCompleteStop] = useState<DeliveryStop | null>(null);
  const [settleRun, setSettleRun] = useState<DeliveryRun | null>(null);
  const offlineStore = useMemo(() => createIndexedDbOfflineStore(), []);
  const [offlineEntries, setOfflineEntries] = useState<OfflineDeliveryEntry[]>([]);
  const [provisionalEntry, setProvisionalEntry] = useState<OfflineDeliveryEntry | null>(null);
  const [syncing, setSyncing] = useState(false);
  const syncRef = useRef<() => void>(() => {});

  const refreshOffline = useCallback(async () => {
    try {
      setOfflineEntries(await offlineStore.list());
    } catch {
      setOfflineEntries([]);
    }
  }, [offlineStore]);

  const handleError = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      onUnauthorized();
      return;
    }
    setError(describeErrorMessage(err));
  }, [onUnauthorized]);

  const reload = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError('');
    try {
      const [runRes, zoneRes, errandRes] = await Promise.all([
        api.listDeliveryRuns(token, { branchId }),
        api.listDeliveryZones(token, branchId, isAdmin),
        api.listErrands(token, { branchId }),
      ]);
      setRuns(runRes.runs);
      setZones(zoneRes.zones);
      setErrands(errandRes.errands);
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [branchId, token, isAdmin, handleError]);

  const syncPending = useCallback(async () => {
    if (syncing || !token) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setNotice('Sin conexión. Los comprobantes provisionales seguirán guardados en este dispositivo.');
      return;
    }
    setSyncing(true);
    try {
      const result = await syncOfflineDeliveries(offlineStore, (entry) =>
        api.completeDeliveryStop(token, entry.stopId, entry.payload),
      );
      await refreshOffline();
      if (result.synced > 0) {
        setNotice(`${result.synced} parada(s) sincronizada(s). El recibo oficial REC-RUTA fue emitido por el servidor.`);
        await reload();
      }
      if (result.conflicts > 0) {
        setError(`${result.conflicts} registro(s) con conflicto de sincronización. La evidencia quedó preservada para revisión del ADMIN.`);
      }
      if (result.authFailed) onUnauthorized();
      else if (result.synced === 0 && result.remaining === 0) {
        setNotice('Cola offline sincronizada.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onUnauthorized();
      else setError(describeErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  }, [syncing, token, offlineStore, refreshOffline, reload, onUnauthorized]);

  syncRef.current = () => { void syncPending(); };

  useEffect(() => {
    setSelectedRunId('');
    setErrandCreateOpen(false);
    setCompleteErrand(null);
    void reload();
  }, [reload]);

  useEffect(() => {
    void refreshOffline();
    const onOnline = () => syncRef.current();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [refreshOffline]);

  useEffect(() => {
    if (!branchId || !canDispatch) return;
    Promise.all([api.listDeliveryCouriers(token, branchId), api.listShipments(token, { branchId, status: 'EN_BODEGA_JINOTEGA', limit: 100 })])
      .then(([courierRes, shipmentRes]) => {
        setCouriers(courierRes.couriers);
        setEligible(shipmentRes.shipments.filter((shipment) => shipment.customerId));
      })
      .catch(handleError);
  }, [branchId, token, canDispatch, handleError]);

  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? null;
  const pendingRun = (run: DeliveryRun) => run.stops.some((stop) => stop.outcome === 'PENDING' || stop.syncConflict);
  const localPendingForRun = (runId: string) => offlineEntries.some((entry) => entry.runId === runId && entry.status === 'PENDING');
  const localPendingForStop = (stopId: string) => offlineEntries.find((entry) => entry.stopId === stopId && entry.status === 'PENDING');
  const pendingOffline = offlineEntries.filter((entry) => entry.status === 'PENDING');
  const conflictOffline = offlineEntries.filter((entry) => entry.status === 'CONFLICT');

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Motomandados</p>
          <h1>Entregas</h1>
          <p className="muted">Rutas, intentos, comprobantes y liquidación de cobros en calle.</p>
        </div>
        <div className="view-actions">
          {pendingOffline.length > 0 && (
            <button type="button" className="btn btn-secondary" onClick={() => void syncPending()} disabled={syncing}>
              <Icon name="refresh" size={16} /> {syncing ? 'Sincronizando…' : `Sincronizar pendientes (${pendingOffline.length})`}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => void reload()} disabled={loading}>
            <Icon name="refresh" size={16} /> Actualizar
          </button>
          {canDispatch && tab === 'routes' && (
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={16} /> Nueva ruta
            </button>
          )}
          {canCreateErrand && tab === 'errands' && (
            <button type="button" className="btn btn-primary" onClick={() => setErrandCreateOpen(true)}>
              <Icon name="plus" size={16} /> Nuevo mandado
            </button>
          )}
        </div>
      </header>

      <div className="tabs" role="tablist">
        <button type="button" className={`tab ${tab === 'routes' ? 'active' : ''}`} onClick={() => setTab('routes')}>Rutas</button>
        <button type="button" className={`tab ${tab === 'errands' ? 'active' : ''}`} onClick={() => setTab('errands')}>Mandados</button>
        {!isRepartidor && (
          <button type="button" className={`tab ${tab === 'zones' ? 'active' : ''}`} onClick={() => setTab('zones')}>Zonas de entrega</button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}
      {(pendingOffline.length > 0 || conflictOffline.length > 0) && (
        <section className="alert alert-warning offline-queue-box">
          <strong>Cola offline de este dispositivo:</strong> {pendingOffline.length} pendiente(s), {conflictOffline.length} conflicto(s).
          <div className="row-actions">
            {pendingOffline.map((entry) => (
              <button key={entry.idempotencyKey} type="button" className="btn btn-secondary btn-sm" onClick={() => setProvisionalEntry(entry)}>
                Ver provisional {entry.provisionalCode} · {entry.trackingCode}
              </button>
            ))}
            {conflictOffline.map((entry) => (
              <span key={entry.idempotencyKey} className="badge badge-danger">
                SYNC_CONFLICT {entry.provisionalCode} · {entry.trackingCode}
              </span>
            ))}
          </div>
        </section>
      )}

      {tab === 'routes' && (
        <div className="delivery-layout">
          <section className="panel">
            <header className="panel-header">
              <h2>{isRepartidor ? 'Mis rutas' : 'Rutas de la sucursal'}</h2>
              <span className="muted">{runs.length} rutas</span>
            </header>
            {runs.length === 0 ? (
              <p className="empty-state">{loading ? 'Cargando rutas…' : 'No hay rutas registradas.'}</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Código</th><th>Repartidor</th><th>Estado</th><th>Paradas</th><th>Efectivo</th><th>Inicio</th></tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr key={run.id} className={run.id === selectedRunId ? 'row-selected' : ''} onClick={() => setSelectedRunId(run.id)}>
                        <td><strong>{run.runCode}</strong></td>
                        <td>{run.courier.fullName}</td>
                        <td><span className={`badge badge-${runStatusTone(run.status)}`}>{runStatusLabel(run.status)}</span></td>
                        <td>{run.stops.filter((stop) => stop.outcome === 'DELIVERED').length}/{run.stops.length}</td>
                        <td>{formatMoney(run.collectedCashNio, 'NIO')}</td>
                        <td>{formatDateTime(run.startedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedRun && (
            <section className="panel">
              <header className="panel-header">
                <div>
                  <h2>{selectedRun.runCode}</h2>
                  <p className="muted">{selectedRun.courier.fullName} · {formatDateTime(selectedRun.startedAt)}</p>
                </div>
                <div className="row-actions">
                  <span className={`badge badge-${runStatusTone(selectedRun.status)}`}>{runStatusLabel(selectedRun.status)}</span>
                  {localPendingForRun(selectedRun.id) && (
                    <span className="badge badge-warning">Cola offline pendiente: no se puede liquidar</span>
                  )}
                  {canSettle && selectedRun.status === 'IN_PROGRESS' && !pendingRun(selectedRun) && !localPendingForRun(selectedRun.id) && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setSettleRun(selectedRun)}>Liquidar ruta</button>
                  )}
                </div>
              </header>
              {selectedRun.status === 'SETTLED' && (
                <div className="alert alert-success">
                  Liquidada en caja: efectivo {formatMoney(selectedRun.collectedCashNio, 'NIO')} + US$ {selectedRun.collectedCashUsd} · comisión {formatMoney(selectedRun.courierFeeNio, 'NIO')}
                </div>
              )}
              <div className="delivery-stops">
                {selectedRun.stops.map((stop) => (
                  <article key={stop.id} className="delivery-stop-card">
                    <div className="delivery-stop-top">
                      <div>
                        <strong>#{stop.sequence} · {stop.trackingCode}</strong>
                        <p className="muted">{stop.shipment.customer?.fullName ?? 'Sin cliente'} · {stop.shipment.deliveryAddress || stop.shipment.customer?.address || 'Sin dirección'}</p>
                      </div>
                      <div className="row-actions">
                        <span className={`badge badge-${stopBadge(stop.outcome)}`}>{stopOutcomeLabel(stop.outcome)}</span>
                        {stop.syncConflict && <span className="badge badge-danger">SYNC_CONFLICT</span>}
                        {stop.isOfflineSync && stop.outcome !== 'PENDING' && <span className="badge badge-info">Sincronizado offline</span>}
                        {localPendingForStop(stop.id) && <span className="badge badge-warning">En cola offline</span>}
                      </div>
                    </div>
                    <div className="delivery-stop-meta">
                      <span>Saldo guía: {formatMoney(stop.shipment.totalBaseNio, 'NIO')}</span>
                      <span>Entrega domicilio: {formatMoney(stop.deliveryFeeNio, 'NIO')}</span>
                      <span>Intentos: {stop.shipment.deliveryAttemptCount}</span>
                      {stop.deliveryReceipt && <span>Recibo: <strong>{stop.deliveryReceipt.receiptNumber}</strong></span>}
                    </div>
                    {stop.outcome === 'DELIVERED' && (
                      <p className="muted">
                        Cobro: {stop.collectionMethod} · NIO {stop.collectedNio} · USD {stop.collectedUsd} · Transf. {stop.collectedTransferNio}
                        {stop.receivedByName ? ` · Recibió ${stop.receivedByName}` : ''}
                      </p>
                    )}
                    {stop.outcome === 'FAILED_ATTEMPT' && <p className="muted">Motivo: {stop.failureReason}</p>}
                    {stop.outcome === 'PENDING' && !localPendingForStop(stop.id) && ['ADMIN', 'REPARTIDOR'].includes(role) && selectedRun.status === 'IN_PROGRESS' && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCompleteStop(stop)}>
                        Registrar resultado
                      </button>
                    )}
                    {localPendingForStop(stop.id) && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                        const entry = localPendingForStop(stop.id);
                        if (entry) setProvisionalEntry(entry);
                      }}>
                        Ver comprobante provisional
                      </button>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {tab === 'zones' && (
        <ZonesPanel token={token} branchId={branchId} zones={zones} canEdit={isAdmin} onSaved={() => void reload()} onError={handleError} />
      )}

      {tab === 'errands' && (
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>{isRepartidor ? 'Mis mandados asignados' : 'Mandados generales'}</h2>
              <p className="muted">Fondo de terceros (2103.02) separado de la tarifa de servicio (4101.04).</p>
            </div>
            <span className="muted">{errands.length} mandados</span>
          </header>
          {errands.length === 0 ? (
            <p className="empty-state">{loading ? 'Cargando mandados…' : 'No hay mandados registrados.'}</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Código</th><th>Tipo</th><th>Solicitante</th><th>Repartidor</th><th>Fondo tercero</th><th>Tarifa</th><th>Estado</th><th /></tr>
                </thead>
                <tbody>
                  {errands.map((errand) => (
                    <tr key={errand.id}>
                      <td><strong>{errand.errandCode}</strong><br /><small className="muted">{errand.isInternalCompany ? 'Interno' : 'Externo'}</small></td>
                      <td>{errandTypeLabel(errand.type)}</td>
                      <td>{errand.requesterName}<br /><small className="muted">{errand.description}</small></td>
                      <td>{errand.courier.fullName}</td>
                      <td>{formatMoney(errand.purchaseAdvanceNio, 'NIO')}</td>
                      <td>{formatMoney(errand.serviceFeeNio, 'NIO')}</td>
                      <td>
                        <span className={`badge badge-${errandStatusTone(errand.status)}`}>{errandStatusLabel(errand.status)}</span>
                        {errand.status === 'COMPLETADO' && <><br /><small className="muted">{formatDateTime(errand.completedAt)}</small></>}
                      </td>
                      <td>
                        {errand.status !== 'COMPLETADO' && errand.status !== 'ANULADO' && canCompleteErrand && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompleteErrand(errand)}>Completar</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {errandCreateOpen && (
        <CreateErrandModal
          token={token}
          branchId={branchId}
          couriers={couriers}
          onClose={() => setErrandCreateOpen(false)}
          onCreated={async (errand) => {
            setErrandCreateOpen(false);
            setNotice(`Mandado ${errand.errandCode} creado y asignado.`);
            await reload();
          }}
          onError={handleError}
        />
      )}

      {completeErrand && (
        <CompleteErrandModal
          token={token}
          errand={completeErrand}
          onClose={() => setCompleteErrand(null)}
          onDone={async (message) => {
            setCompleteErrand(null);
            setNotice(message);
            await reload();
          }}
          onError={handleError}
        />
      )}

      {createOpen && (
        <CreateRunModal
          token={token}
          branchId={branchId}
          couriers={couriers}
          shipments={eligible}
          zones={zones.filter((zone) => zone.active)}
          onClose={() => setCreateOpen(false)}
          onCreated={async (run) => {
            setCreateOpen(false);
            setNotice(`Ruta ${run.runCode} despachada con ${run.stops.length} parada(s).`);
            await reload();
            setSelectedRunId(run.id);
          }}
          onError={handleError}
        />
      )}

      {completeStop && (
        <CompleteStopModal
          token={token}
          runId={selectedRunId}
          stop={completeStop}
          offlineStore={offlineStore}
          onClose={() => setCompleteStop(null)}
          onQueued={async (entry) => {
            setCompleteStop(null);
            setProvisionalEntry(entry);
            await refreshOffline();
            setNotice(`Parada guardada sin conexión. Comprobante provisional ${entry.provisionalCode}.`);
          }}
          onDone={async (message) => {
            setCompleteStop(null);
            setNotice(message);
            await reload();
          }}
          onError={handleError}
        />
      )}

      {provisionalEntry && <ProvisionalReceipt entry={provisionalEntry} onClose={() => setProvisionalEntry(null)} />}

      {settleRun && (
        <SettleRunModal
          token={token}
          branchId={branchId}
          run={settleRun}
          onClose={() => setSettleRun(null)}
          onDone={async () => {
            setSettleRun(null);
            setNotice('Ruta liquidada y asiento contable generado.');
            await reload();
          }}
          onError={handleError}
        />
      )}
    </div>
  );
}

const ERRAND_ERROR_MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: 'Revisa los datos: hay campos inválidos o incompletos.',
  COURIER_INVALID: 'El repartidor seleccionado no es un motomandado activo.',
  COURIER_BRANCH_MISMATCH: 'El repartidor pertenece a otra sucursal.',
  INTERNAL_ERRAND_FEE_NOT_ALLOWED: 'Los mandados internos no pueden tener tarifa de servicio.',
  ERRAND_FORBIDDEN: 'Solo el repartidor asignado o un usuario autorizado puede completar este mandado.',
  ERRAND_NOT_FOUND: 'El mandado ya no existe.',
  ERRAND_CANCELLED: 'El mandado está anulado.',
  FORBIDDEN: 'No tienes permiso para realizar esta acción.',
  BRANCH_FORBIDDEN: 'No tienes acceso a esta sucursal.',
};

function errandErrorMessage(err: unknown) {
  return describeError(err, ERRAND_ERROR_MESSAGES, 'No se pudo completar la operación del mandado.');
}

function CreateErrandModal({
  token,
  branchId,
  couriers,
  onClose,
  onCreated,
  onError,
}: {
  token: string;
  branchId: string;
  couriers: DeliveryCourier[];
  onClose: () => void;
  onCreated: (errand: GeneralErrand) => void | Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [courierId, setCourierId] = useState(couriers[0]?.id ?? '');
  const [type, setType] = useState<ErrandType>('COMPRA_ENCARGO');
  const [requesterName, setRequesterName] = useState('');
  const [requesterPhone, setRequesterPhone] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [description, setDescription] = useState('');
  const [advance, setAdvance] = useState('0.00');
  const [fee, setFee] = useState('0.00');
  const [internal, setInternal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  const submit = async () => {
    if (!courierId || requesterName.trim().length < 2 || pickupAddress.trim().length < 3 || dropoffAddress.trim().length < 3 || description.trim().length < 3) {
      setLocalError('Completa repartidor, solicitante, direcciones y descripción.');
      return;
    }
    setSaving(true);
    setLocalError('');
    try {
      const { errand } = await api.createErrand(token, {
        branchId,
        courierId,
        type,
        requesterName: requesterName.trim(),
        ...(requesterPhone.trim() ? { requesterPhone: requesterPhone.trim() } : {}),
        pickupAddress: pickupAddress.trim(),
        dropoffAddress: dropoffAddress.trim(),
        description: description.trim(),
        purchaseAdvanceNio: advance.trim() || '0.00',
        serviceFeeNio: internal ? '0.00' : fee.trim() || '0.00',
        isInternalCompany: internal,
      });
      await onCreated(errand);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onError(err);
      else setLocalError(errandErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Nuevo mandado general"
      onClose={onClose}
      footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? 'Registrando…' : 'Registrar mandado'}</button></>}
    >
      {localError && <div className="alert alert-error">{localError}</div>}
      <div className="form-grid">
        <label className="field"><span>Repartidor</span>
          <select value={courierId} onChange={(event) => setCourierId(event.target.value)}>
            <option value="">Seleccionar…</option>
            {couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.fullName}{courier.vehiclePlate ? ` · ${courier.vehiclePlate}` : ''}</option>)}
          </select>
        </label>
        <label className="field"><span>Tipo de mandado</span>
          <select value={type} onChange={(event) => setType(event.target.value as ErrandType)}>
            <option value="COMPRA_ENCARGO">Compra por encargo</option>
            <option value="MENSAJERIA_LOCAL">Mensajería local</option>
            <option value="TRAMITE_BANCARIO">Trámite bancario</option>
            <option value="DILIGENCIA_INTERNA">Diligencia interna</option>
          </select>
        </label>
        <label className="field"><span>Solicitante</span><input value={requesterName} onChange={(event) => setRequesterName(event.target.value)} maxLength={120} /></label>
        <label className="field"><span>Teléfono solicitante (opcional)</span><input value={requesterPhone} onChange={(event) => setRequesterPhone(event.target.value)} maxLength={20} /></label>
        <label className="field"><span>Dirección de retiro</span><input value={pickupAddress} onChange={(event) => setPickupAddress(event.target.value)} maxLength={200} /></label>
        <label className="field"><span>Dirección de entrega</span><input value={dropoffAddress} onChange={(event) => setDropoffAddress(event.target.value)} maxLength={200} /></label>
        <label className="field"><span>Descripción</span><input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} /></label>
        <label className="field"><span>Fondo de terceros (NIO)</span><input value={advance} onChange={(event) => setAdvance(event.target.value)} inputMode="decimal" placeholder="0.00" />
          <small className="muted">Se registra como custodia 2103.02, no es ingreso.</small>
        </label>
        <label className="field"><span>Tarifa del servicio (NIO)</span><input value={internal ? '0.00' : fee} onChange={(event) => setFee(event.target.value)} inputMode="decimal" disabled={internal} placeholder="0.00" />
          <small className="muted">Único monto reconocido como ingreso 4101.04.</small>
        </label>
        <label className="checkbox-row"><input type="checkbox" checked={internal} onChange={(event) => { setInternal(event.target.checked); if (event.target.checked) setFee('0.00'); }} /><span>Diligencia interna de la empresa (tarifa 0)</span></label>
      </div>
    </Modal>
  );
}

function CompleteErrandModal({
  token,
  errand,
  onClose,
  onDone,
  onError,
}: {
  token: string;
  errand: GeneralErrand;
  onClose: () => void;
  onDone: (message: string) => void | Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  const useMyLocation = () => {
    if (!navigator.geolocation) { setLocalError('Este dispositivo no soporta GPS.'); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(7));
        setLng(position.coords.longitude.toFixed(7));
      },
      () => setLocalError('No se pudo obtener GPS. Activa la ubicación e intenta de nuevo.'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const submit = async () => {
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!lat.trim() || !lng.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      setLocalError('Captura tu ubicación GPS o ingresa coordenadas válidas antes de completar.');
      return;
    }
    setSaving(true);
    setLocalError('');
    try {
      const { errand: updated, replayed } = await api.completeErrand(token, errand.id, {
        completionLat: latitude,
        completionLng: longitude,
        ...(proofPhotoUrl.trim() ? { proofPhotoUrl: proofPhotoUrl.trim() } : {}),
        ...(notes.trim() ? { completionNotes: notes.trim() } : {}),
      });
      await onDone(replayed
        ? `El mandado ${updated.errandCode} ya estaba completado.`
        : `Mandado ${updated.errandCode} completado. ${Number(updated.serviceFeeNio) > 0 ? 'Tarifa registrada en 4101.04.' : 'Sin ingreso por tarifa.'}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onError(err);
      else setLocalError(errandErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Completar mandado ${errand.errandCode}`}
      onClose={onClose}
      footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? 'Completando…' : 'Completar mandado'}</button></>}
    >
      {localError && <div className="alert alert-error">{localError}</div>}
      <p className="muted">
        {errand.requesterName} · {errandTypeLabel(errand.type)} · Fondo de terceros {formatMoney(errand.purchaseAdvanceNio, 'NIO')} · Tarifa {formatMoney(errand.serviceFeeNio, 'NIO')}
      </p>
      <div className="form-grid">
        <label className="field"><span>Latitud GPS</span><input value={lat} onChange={(event) => setLat(event.target.value)} inputMode="decimal" placeholder="13.0919000" /></label>
        <label className="field"><span>Longitud GPS</span><input value={lng} onChange={(event) => setLng(event.target.value)} inputMode="decimal" placeholder="-86.0011000" /></label>
        <label className="field"><span>URL de foto de evidencia (opcional)</span><input value={proofPhotoUrl} onChange={(event) => setProofPhotoUrl(event.target.value)} maxLength={300} /></label>
        <label className="field"><span>Notas de cierre (opcional)</span><input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} /></label>
      </div>
      <div className="row-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={useMyLocation}>Capturar GPS</button>
        <span className="muted">{lat && lng ? `GPS: ${lat}, ${lng}` : 'Sin ubicación GPS'}</span>
      </div>
    </Modal>
  );
}

function CreateRunModal({
  token,
  branchId,
  couriers,
  shipments,
  zones,
  onClose,
  onCreated,
  onError,
}: {
  token: string;
  branchId: string;
  couriers: DeliveryCourier[];
  shipments: Shipment[];
  zones: DeliveryZone[];
  onClose: () => void;
  onCreated: (run: DeliveryRun) => void;
  onError: (err: unknown) => void;
}) {
  const [courierId, setCourierId] = useState(couriers[0]?.id ?? '');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [zoneId, setZoneId] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  const toggle = (id: string) => setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const submit = async () => {
    if (!courierId || !selected.length) {
      setLocalError('Selecciona un repartidor y al menos una guía.');
      return;
    }
    setSaving(true);
    setLocalError('');
    try {
      const { run } = await api.createDeliveryRun(token, {
        branchId,
        courierId,
        ...(vehiclePlate.trim() ? { vehiclePlate: vehiclePlate.trim() } : {}),
        stops: selected.map((shipmentId) => ({ shipmentId, ...(zoneId ? { deliveryZoneId: zoneId } : {}) })),
      });
      onCreated(run);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onError(err);
      else setLocalError(describeErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Nueva ruta de motomandado" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? 'Despachando…' : 'Despachar ruta'}</button></>}>
      {localError && <div className="alert alert-error">{localError}</div>}
      <div className="form-grid">
        <label className="field"><span>Repartidor</span>
          <select value={courierId} onChange={(event) => setCourierId(event.target.value)}>
            <option value="">Seleccionar…</option>
            {couriers.map((courier) => <option key={courier.id} value={courier.id}>{courier.fullName}{courier.vehiclePlate ? ` · ${courier.vehiclePlate}` : ''}</option>)}
          </select>
        </label>
        <label className="field"><span>Placa vehículo (opcional)</span><input value={vehiclePlate} onChange={(event) => setVehiclePlate(event.target.value)} maxLength={20} /></label>
        <label className="field"><span>Zona de entrega para las paradas</span>
          <select value={zoneId} onChange={(event) => setZoneId(event.target.value)}>
            <option value="">Sin tarifa de domicilio (retiro en oficina)</option>
            {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} · {formatMoney(zone.feeNio, 'NIO')}</option>)}
          </select>
          <small className="muted">La tarifa por parada cubre 2 intentos. Tras el segundo fallo se requiere nueva tarifa.</small>
        </label>
      </div>
      <div className="field"><span>Guías en bodega Jinotega ({shipments.length})</span>
        {shipments.length === 0 ? <p className="muted">No hay guías elegibles en EN_BODEGA_JINOTEGA.</p> : (
          <div className="checkbox-list">
            {shipments.map((shipment) => (
              <label key={shipment.id} className="checkbox-row">
                <input type="checkbox" checked={selected.includes(shipment.id)} onChange={() => toggle(shipment.id)} />
                <span><strong>{shipment.trackingCode}</strong> · {shipment.customerId ?? 'Cliente'} · {formatMoney(shipment.totalBaseNio, 'NIO')}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function CompleteStopModal({ token, runId, stop, offlineStore, onClose, onDone, onQueued, onError }: {
  token: string;
  runId: string;
  stop: DeliveryStop;
  offlineStore: OfflineQueueStore;
  onClose: () => void;
  onDone: (message: string) => void;
  onQueued: (entry: OfflineDeliveryEntry) => void | Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [outcome, setOutcome] = useState<'DELIVERED' | 'FAILED_ATTEMPT'>('DELIVERED');
  const [method, setMethod] = useState<'CASH_NIO' | 'CASH_USD' | 'TRANSFER_NIO' | 'PREPAID_OR_CREDIT'>('CASH_NIO');
  const [collected, setCollected] = useState(dueForStop(stop).toFixed(2));
  const [receivedByName, setReceivedByName] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState('/api/v1/uploads/pod.jpg');
  const [offline, setOffline] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const [browserOffline, setBrowserOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);

  useEffect(() => {
    const onOnline = () => setBrowserOffline(false);
    const onOffline = () => setBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const useMyLocation = () => {
    if (!navigator.geolocation) { setLocalError('Este dispositivo no soporta GPS.'); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => setCoords({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => setLocalError('No se pudo obtener GPS. Activa la ubicación e intenta de nuevo.'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const submit = async () => {
    if (!coords) { setLocalError('Captura tu ubicación GPS antes de registrar la parada.'); return; }
    const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
    const mustQueue = offline || browserOffline || !onlineNow;
    if (outcome === 'DELIVERED' && method === 'TRANSFER_NIO' && mustQueue) {
      setLocalError('La transferencia requiere conexión. Registra un intento fallido o espera señal.');
      return;
    }
    if (outcome === 'DELIVERED' && mustQueue && !isOfflineMethodAllowed(method)) {
      setLocalError('Sin conexión solo se permite efectivo NIO/USD o prepagado/crédito autorizado.');
      return;
    }
    setSaving(true); setLocalError('');
    const key = crypto.randomUUID();
    const recordedAt = new Date().toISOString();
    const base = {
      idempotencyKey: key, outcome, latitude: coords.lat, longitude: coords.lng, proofPhotoUrl: proofPhotoUrl.trim(),
      clientRecordedAt: recordedAt, isOfflineSync: mustQueue,
    };
    const payload = outcome === 'DELIVERED'
      ? {
          ...base,
          collectionMethod: method,
          receivedByName: receivedByName.trim(),
          ...(method === 'CASH_NIO' ? { collectedNio: collected } : {}),
          ...(method === 'CASH_USD' ? { collectedUsd: collected } : {}),
          ...(method === 'TRANSFER_NIO' ? { collectedTransferNio: collected, transferReference: receivedByName.trim() } : {}),
        }
      : { ...base, failureReason: failureReason.trim() };
    try {
      if (mustQueue) {
        const entry = await enqueueOfflineDelivery(offlineStore, {
          stopId: stop.id,
          runId,
          trackingCode: stop.trackingCode,
          sequence: stop.sequence,
          payload: payload as never,
        });
        await onQueued(entry);
        return;
      }
      const result = await api.completeDeliveryStop(token, stop.id, payload as never);
      onDone(result.stop.deliveryReceipt ? `Entrega registrada. Comprobante ${result.stop.deliveryReceipt.receiptNumber}` : 'Intento fallido registrado; la guía volvió a bodega.');
    } catch (err) {
      if (!(err instanceof ApiError) && err instanceof TypeError) {
        if (outcome === 'DELIVERED' && !isOfflineMethodAllowed(method)) {
          setLocalError('Se perdió la conexión y este método de cobro requiere señal. La parada no fue registrada.');
          return;
        }
        try {
          const entry = await enqueueOfflineDelivery(offlineStore, {
            stopId: stop.id,
            runId,
            trackingCode: stop.trackingCode,
            sequence: stop.sequence,
            payload: { ...payload, isOfflineSync: true } as never,
          });
          await onQueued(entry);
        } catch (queueErr) {
          setLocalError(describeErrorMessage(queueErr));
        }
        return;
      }
      if (err instanceof ApiError && err.status === 401) onError(err);
      else if (err instanceof ApiError && err.code === 'SYNC_CONFLICT') setLocalError('Conflicto de sincronización: la guía ya fue anulada, entregada o cobrada. Se preservó la evidencia para revisión del ADMIN.');
      else if (err instanceof ApiError && err.code === 'COD_COLLECTION_MISMATCH') setLocalError('El monto cobrado no coincide con el flete y COD pendientes de la guía. Ajusta el cobro.');
      else setLocalError(describeErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Parada #${stop.sequence} · ${stop.trackingCode}`} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? 'Registrando…' : 'Registrar parada'}</button></>}>
      {localError && <div className="alert alert-error">{localError}</div>}
      <div className="form-grid">
        <label className="field"><span>Resultado</span>
          <select value={outcome} onChange={(event) => setOutcome(event.target.value as typeof outcome)}>
            <option value="DELIVERED">Entregado</option>
            <option value="FAILED_ATTEMPT">Intento fallido</option>
          </select>
        </label>
        {outcome === 'DELIVERED' ? (
          <>
            {stop.shipment.paymentMode === 'COD' && (
              <p className="muted">
                COD a cobrar: {formatMoney(stop.shipment.codAmountNio, 'NIO')} · COD ya cobrado:{' '}
                {formatMoney(stop.shipment.codCollectedNio, 'NIO')} · Tarifa de entrega:{' '}
                {formatMoney(stop.deliveryFeeNio, 'NIO')}
              </p>
            )}
            <label className="field"><span>Método de cobro</span>
              <select value={method} onChange={(event) => { const next = event.target.value as typeof method; setMethod(next); if (next === 'PREPAID_OR_CREDIT') setCollected('0.00'); else setCollected(dueForStop(stop).toFixed(2)); }}>
                <option value="CASH_NIO">Efectivo Córdobas</option>
                <option value="CASH_USD">Efectivo Dólares</option>
                <option value="TRANSFER_NIO" disabled={offline || browserOffline}>Transferencia NIO (requiere conexión)</option>
                <option value="PREPAID_OR_CREDIT">Prepagado / Crédito autorizado</option>
              </select>
            </label>
            {method !== 'PREPAID_OR_CREDIT' && (
              <label className="field"><span>Monto cobrado ({method === 'CASH_USD' ? 'USD' : 'NIO'})</span><input value={collected} onChange={(event) => setCollected(event.target.value)} inputMode="decimal" /></label>
            )}
            <label className="field"><span>{method === 'TRANSFER_NIO' ? 'Nombre del receptor' : 'Nombre de quien recibe'}</span><input value={receivedByName} onChange={(event) => setReceivedByName(event.target.value)} maxLength={120} /></label>
            {method === 'TRANSFER_NIO' && <p className="muted">La referencia bancaria se registra en el nombre de quien recibe para esta parada.</p>}
          </>
        ) : (
          <label className="field"><span>Motivo del intento fallido</span><input value={failureReason} onChange={(event) => setFailureReason(event.target.value)} maxLength={300} placeholder="Cliente ausente, dirección no encontrada…" /></label>
        )}
        <label className="field"><span>URL de foto POD</span><input value={proofPhotoUrl} onChange={(event) => setProofPhotoUrl(event.target.value)} /></label>
        <label className="checkbox-row"><input type="checkbox" checked={offline} onChange={(event) => { setOffline(event.target.checked); if (event.target.checked) setMethod('CASH_NIO'); }} /><span>Registro sin conexión (solo efectivo o prepagado/crédito)</span></label>
      </div>
      <div className="row-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={useMyLocation}>Capturar GPS</button>
        <span className="muted">{coords ? `GPS: ${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}` : 'Sin ubicación GPS'}</span>
      </div>
    </Modal>
  );
}

function SettleRunModal({ token, branchId, run, onClose, onDone, onError }: { token: string; branchId: string; run: DeliveryRun; onClose: () => void; onDone: () => void; onError: (err: unknown) => void }) {
  const [fee, setFee] = useState('0.00');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const submit = async () => {
    setSaving(true); setLocalError('');
    try {
      const sessionRes = await api.getCurrentCashSession(token, branchId);
      if (!sessionRes.session) { setLocalError('No hay una sesión de caja abierta para esta sucursal. Abre caja antes de liquidar la ruta.'); return; }
      await api.settleDeliveryRun(token, run.id, { cashSessionId: sessionRes.session.id, courierFeeNio: fee });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onError(err);
      else setLocalError(describeErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`Liquidar ruta ${run.runCode}`} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? 'Liquidando…' : 'Liquidar'}</button></>}>
      {localError && <div className="alert alert-error">{localError}</div>}
      <p className="muted">Efectivo a ingresar: {formatMoney(run.collectedCashNio, 'NIO')} + US$ {run.collectedCashUsd}. Transferencias: {formatMoney(run.collectedTransferNio, 'NIO')}.</p>
      <label className="field"><span>Comisión del repartidor (NIO)</span><input value={fee} onChange={(event) => setFee(event.target.value)} inputMode="decimal" /></label>
    </Modal>
  );
}

function ZonesPanel({ token, branchId, zones, canEdit, onSaved, onError }: { token: string; branchId: string; zones: DeliveryZone[]; canEdit: boolean; onSaved: () => void; onError: (err: unknown) => void }) {
  const [name, setName] = useState('');
  const [feeNio, setFeeNio] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const create = async () => {
    setSaving(true); setLocalError('');
    try {
      await api.createDeliveryZone(token, { branchId, name: name.trim(), feeNio });
      setName(''); setFeeNio(''); onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onError(err);
      else setLocalError(describeErrorMessage(err));
    } finally { setSaving(false); }
  };
  const toggle = async (zone: DeliveryZone) => {
    try { await api.updateDeliveryZone(token, zone.id, { active: !zone.active }); onSaved(); }
    catch (err) { if (err instanceof ApiError && err.status === 401) onError(err); else setLocalError(describeErrorMessage(err)); }
  };
  return (
    <section className="panel">
      <header className="panel-header"><h2>Zonas de entrega</h2><span className="muted">{zones.length} zonas</span></header>
      {localError && <div className="alert alert-error">{localError}</div>}
      {canEdit && (
        <div className="inline-form">
          <label className="field"><span>Nombre</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Zona centro" /></label>
          <label className="field"><span>Tarifa (NIO)</span><input value={feeNio} onChange={(event) => setFeeNio(event.target.value)} inputMode="decimal" placeholder="50.00" /></label>
          <button type="button" className="btn btn-primary" disabled={saving || !name.trim() || !feeNio.trim()} onClick={() => void create()}>Agregar zona</button>
        </div>
      )}
      {zones.length === 0 ? <p className="empty-state">Sin zonas configuradas.</p> : (
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Nombre</th><th>Tarifa</th><th>Estado</th><th /></tr></thead>
          <tbody>{zones.map((zone) => <tr key={zone.id}><td>{zone.name}</td><td>{formatMoney(zone.feeNio, 'NIO')}</td><td><span className={`badge badge-${zone.active ? 'success' : 'neutral'}`}>{zone.active ? 'Activa' : 'Inactiva'}</span></td><td>{canEdit && <button type="button" className="btn btn-secondary btn-sm" onClick={() => void toggle(zone)}>{zone.active ? 'Desactivar' : 'Activar'}</button>}</td></tr>)}</tbody>
        </table></div>
      )}
    </section>
  );
}
