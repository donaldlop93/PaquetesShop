import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Customer, type Shipment, type ShipmentQuote, type Tariff } from '../api';
import {
  describeError,
  formatMoney,
  formatTaxPercent,
  MODALITY_LABELS,
  PAYMENT_MODE_LABELS,
} from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  VALIDATION_ERROR: 'Revisa los datos de la guía. Hay campos vacíos o con formato inválido.',
  INVALID_WEIGHT: 'El peso debe ser mayor a 0 y no superar 5000 lb.',
  TARIFF_NOT_FOUND: 'La tarifa seleccionada no existe.',
  TARIFF_INACTIVE: 'La tarifa seleccionada está inactiva.',
  CUSTOMER_NOT_FOUND: 'El cliente seleccionado no existe.',
  EXCHANGE_RATE_NOT_FOUND: 'No hay tasa de cambio vigente. Pide a contabilidad registrar la tasa del día.',
  IDEMPOTENCY_CONFLICT: 'La solicitud cambió después de enviarse. Cierra el formulario e intenta de nuevo.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal activa.',
  INVALID_DISCOUNT_RULE: 'Hay una regla de descuento inválida configurada para esta tarifa o cliente.',
  FORBIDDEN: 'Tu rol no permite crear guías.',
  ROLE_FORBIDDEN: 'Tu rol no permite crear guías.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

interface ShipmentFormModalProps {
  token: string;
  branchId: string;
  customers: Customer[];
  tariffs: Tariff[];
  onClose: () => void;
  onCreated: (shipment: Shipment) => void;
  onUnauthorized: () => void;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    return (char === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

export function ShipmentFormModal({
  token,
  branchId,
  customers,
  tariffs,
  onClose,
  onCreated,
  onUnauthorized,
}: ShipmentFormModalProps) {
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [customerId, setCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerOptions, setCustomerOptions] = useState<Customer[]>(customers);
  const [customerCatalogError, setCustomerCatalogError] = useState<string | null>(null);
  const [tariffId, setTariffId] = useState(tariffs[0]?.id ?? '');
  const [weightLb, setWeightLb] = useState('1.0000');
  const [isSpecialArticle, setIsSpecialArticle] = useState(false);
  const [paymentMode, setPaymentMode] = useState<'PREPAID' | 'FREIGHT_COLLECT' | 'CREDIT' | 'COD'>('PREPAID');
  const [description, setDescription] = useState('');
  const [declaredValueUsd, setDeclaredValueUsd] = useState('');
  const [codAmountNio, setCodAmountNio] = useState('');
  const [carrierTracking, setCarrierTracking] = useState('');
  const [includeWarehouseReceipt, setIncludeWarehouseReceipt] = useState(false);
  const [wrNumber, setWrNumber] = useState('');
  const [wrPieces, setWrPieces] = useState('1');
  const [wrGrossWeight, setWrGrossWeight] = useState('');
  const [wrNotes, setWrNotes] = useState('');
  const [quote, setQuote] = useState<ShipmentQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const quoteRequestId = useRef(0);
  const selectedTariff = tariffs.find((tariff) => tariff.id === tariffId);
  const selectedCustomer =
    customers.find((customer) => customer.id === customerId) ??
    customerOptions.find((customer) => customer.id === customerId);
  const selectableCustomers = useMemo(() => {
    const byId = new Map(customerOptions.map((customer) => [customer.id, customer]));
    for (const customer of customers) if (!byId.has(customer.id)) byId.set(customer.id, customer);
    if (selectedCustomer) byId.set(selectedCustomer.id, selectedCustomer);
    return [...byId.values()];
  }, [customers, customerOptions, selectedCustomer]);

  useEffect(() => {
    setQuote(null);
    setQuoting(false);
    quoteRequestId.current += 1;
  }, [customerId, tariffId, weightLb, isSpecialArticle]);

  useEffect(() => {
    if (!tariffId && tariffs.length > 0) setTariffId(tariffs[0].id);
  }, [tariffId, tariffs]);

  useEffect(() => {
    const term = customerSearch.trim();
    if (!term) {
      setCustomerOptions(customers);
      setCustomerCatalogError(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      api
        .listCustomers(token, term)
        .then((result) => {
          if (!active) return;
          setCustomerOptions(result.customers);
          setCustomerCatalogError(null);
        })
        .catch((err: unknown) => {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401) {
            onUnauthorized();
            return;
          }
          setCustomerCatalogError('No se pudo buscar clientes. Intenta de nuevo.');
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [customerSearch, customers, token, onUnauthorized]);

  async function handleQuote() {
    setError(null);
    if (!tariffId) {
      setError('Selecciona una tarifa.');
      return;
    }
    const requestId = ++quoteRequestId.current;
    setQuoting(true);
    try {
      const result = await api.quoteShipment(token, {
        tariffId,
        weightLb: weightLb.trim(),
        customerId: customerId || null,
        isSpecialArticle,
      });
      if (requestId !== quoteRequestId.current) return;
      setQuote(result.quote);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (requestId !== quoteRequestId.current) return;
      setQuote(null);
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo calcular la cotización.'));
    } finally {
      if (requestId === quoteRequestId.current) setQuoting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!quote) {
      setError('Calcula la cotización antes de crear la guía.');
      return;
    }
    if (includeWarehouseReceipt && (!wrNumber.trim() || !wrGrossWeight.trim())) {
      setError('Completa número y peso bruto del Warehouse Receipt.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.createShipment(token, {
        idempotencyKey,
        branchId,
        customerId: customerId || null,
        tariffId,
        weightLb: weightLb.trim(),
        isSpecialArticle,
        paymentMode,
        description: description.trim(),
        declaredValueUsd: declaredValueUsd.trim() || null,
        codAmountNio: codAmountNio.trim() || null,
        carrierTracking: carrierTracking.trim() || null,
        warehouseReceipt: includeWarehouseReceipt
          ? {
              number: wrNumber.trim().toUpperCase(),
              pieces: Math.max(1, Number.parseInt(wrPieces, 10) || 1),
              grossWeightLb: wrGrossWeight.trim(),
              notes: wrNotes.trim() || null,
            }
          : null,
      });
      onCreated(result.shipment);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo crear la guía.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Nueva guía"
      subtitle="Cotiza con la tarifa vigente y registra el paquete con su snapshot financiero."
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="shipment-form" className="btn btn-primary" disabled={submitting || quoting}>
            {submitting ? 'Creando guía…' : 'Crear guía'}
          </button>
        </>
      }
    >
      <form id="shipment-form" className="shipment-form" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}

        <div className="shipment-form-main">
          <div className="form-section">
            <h3>Cliente y ruta</h3>
            <div className="form-grid two">
              <div className="field">
                <label htmlFor="shipment-customer-search">Cliente</label>
                <input
                  id="shipment-customer-search"
                  type="search"
                  value={customerSearch}
                  onChange={(event) => setCustomerSearch(event.target.value)}
                  placeholder="Buscar cliente por nombre, teléfono o código…"
                  aria-label="Buscar cliente"
                />
                <select
                  id="shipment-customer"
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                >
                  <option value="">Público general (sin cliente registrado)</option>
                  {selectableCustomers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.fullName} · {customer.code}
                    </option>
                  ))}
                </select>
                {customerCatalogError && <span className="field-hint text-warn">{customerCatalogError}</span>}
                {selectedCustomer && (
                  <span className="field-hint">
                    {selectedCustomer.phone}
                    {selectedCustomer.creditEnabled
                      ? ` · Crédito hasta ${formatMoney(selectedCustomer.creditLimitNio, 'NIO')}`
                      : ' · Sin crédito habilitado'}
                  </span>
                )}
              </div>
              <div className="field">
                <label htmlFor="shipment-tariff">Tarifa *</label>
                <select
                  id="shipment-tariff"
                  value={tariffId}
                  onChange={(event) => setTariffId(event.target.value)}
                  required
                >
                  {tariffs.length === 0 && <option value="">No hay tarifas activas</option>}
                  {tariffs.map((tariff) => (
                    <option key={tariff.id} value={tariff.id}>
                      {MODALITY_LABELS[tariff.modality] ?? tariff.modality} · {tariff.name} ·{' '}
                      {formatMoney(tariff.ratePerLb, tariff.currency)}/lb
                    </option>
                  ))}
                </select>
                {selectedTariff && (
                  <span className="field-hint">
                    IVA {selectedTariff.isTaxable ? `incluido (${formatTaxPercent(selectedTariff.taxRate)})` : 'no aplica'} · recargo
                    especial {formatMoney(selectedTariff.specialArticleFee, selectedTariff.currency)}
                  </span>
                )}
              </div>
              <div className="field">
                <label htmlFor="shipment-weight">Peso en libras (lb) *</label>
                <input
                  id="shipment-weight"
                  inputMode="decimal"
                  value={weightLb}
                  onChange={(event) => setWeightLb(event.target.value)}
                  placeholder="1.5000"
                  required
                />
                <span className="field-hint">Peso exacto hasta 4 decimales; sin redondeo ni peso volumétrico.</span>
              </div>
              <div className="field">
                <label htmlFor="shipment-payment">Modo de pago</label>
                <select
                  id="shipment-payment"
                  value={paymentMode}
                  onChange={(event) =>
                    setPaymentMode(event.target.value as 'PREPAID' | 'FREIGHT_COLLECT' | 'CREDIT' | 'COD')
                  }
                >
                  {Object.entries(PAYMENT_MODE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field field-full">
                <label htmlFor="shipment-description">Descripción del contenido *</label>
                <input
                  id="shipment-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Ej. Ropa, repuestos, documentos, calzado"
                  minLength={3}
                  maxLength={300}
                  required
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <h3>Opciones del paquete</h3>
            <div className="form-grid two">
              <label className="checkbox-card compact">
                <input
                  type="checkbox"
                  checked={isSpecialArticle}
                  onChange={(event) => setIsSpecialArticle(event.target.checked)}
                />
                <span>
                  <strong>Artículo especial</strong>
                  <small>Aplica el recargo configurado en la tarifa.</small>
                </span>
              </label>
              <div className="field">
                <label htmlFor="shipment-value">Valor declarado (USD, informativo)</label>
                <input
                  id="shipment-value"
                  inputMode="decimal"
                  value={declaredValueUsd}
                  onChange={(event) => setDeclaredValueUsd(event.target.value)}
                  placeholder="0.00"
                />
              </div>
              <div className="field">
                <label htmlFor="shipment-cod">Monto COD en córdobas</label>
                <input
                  id="shipment-cod"
                  inputMode="decimal"
                  value={codAmountNio}
                  onChange={(event) => setCodAmountNio(event.target.value)}
                  placeholder="0.00"
                />
              </div>
              <div className="field">
                <label htmlFor="shipment-carrier">Tracking de tienda / proveedor</label>
                <input
                  id="shipment-carrier"
                  value={carrierTracking}
                  onChange={(event) => setCarrierTracking(event.target.value)}
                  placeholder="Opcional"
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <label className="checkbox-card compact">
              <input
                type="checkbox"
                checked={includeWarehouseReceipt}
                onChange={(event) => {
                  setIncludeWarehouseReceipt(event.target.checked);
                  if (event.target.checked && !wrGrossWeight) setWrGrossWeight(weightLb);
                }}
              />
              <span>
                <strong>Vincular Warehouse Receipt (WR)</strong>
                <small>Un WR puede agrupar varios paquetes. No sobrescribe totales existentes.</small>
              </span>
            </label>
            {includeWarehouseReceipt && (
              <div className="form-grid two section-top">
                <div className="field">
                  <label htmlFor="shipment-wr">Número de WR *</label>
                  <input
                    id="shipment-wr"
                    value={wrNumber}
                    onChange={(event) => setWrNumber(event.target.value.toUpperCase())}
                    placeholder="WR-123456"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="shipment-wr-pieces">Piezas del WR</label>
                  <input
                    id="shipment-wr-pieces"
                    type="number"
                    min={1}
                    value={wrPieces}
                    onChange={(event) => setWrPieces(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="shipment-wr-weight">Peso bruto del WR (lb) *</label>
                  <input
                    id="shipment-wr-weight"
                    inputMode="decimal"
                    value={wrGrossWeight}
                    onChange={(event) => setWrGrossWeight(event.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="shipment-wr-notes">Notas del WR</label>
                  <input
                    id="shipment-wr-notes"
                    value={wrNotes}
                    onChange={(event) => setWrNotes(event.target.value)}
                    placeholder="Opcional"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="quote-panel">
          <div className="quote-panel-header">
            <div>
              <p className="eyebrow">Cotización</p>
              <h3>Resumen de cargos</h3>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleQuote()}
              disabled={quoting || !tariffId}
            >
              <Icon name="refresh" size={15} />
              {quoting ? 'Calculando…' : quote ? 'Recotizar' : 'Cotizar'}
            </button>
          </div>

          {!quote ? (
            <div className="quote-empty">
              <Icon name="receipt" size={28} />
              <p>Completa peso y tarifa, luego pulsa <strong>Cotizar</strong> para ver el desglose oficial.</p>
            </div>
          ) : (
            <div className="quote-breakdown">
              {quote.rateStaleAlert && (
                <p className="alert alert-warning">
                  <Icon name="alert" size={15} />
                  Tasa con fecha {quote.exchangeRateDate}; podría estar desactualizada.
                </p>
              )}
              <div className="quote-line">
                <span>Flete ({quote.weightLb} lb × {formatMoney(quote.ratePerLb, quote.currency)})</span>
                <strong className="tabular">{formatMoney(quote.freightOriginal, quote.currency)}</strong>
              </div>
              {Number(quote.specialFeeOriginal) > 0 && (
                <div className="quote-line">
                  <span>Recargo artículo especial</span>
                  <strong className="tabular">{formatMoney(quote.specialFeeOriginal, quote.currency)}</strong>
                </div>
              )}
              {Number(quote.discountAmountOriginal) > 0 && (
                <div className="quote-line discount">
                  <span>
                    Descuento {quote.discountScope === 'CUSTOMER' ? 'cliente' : 'tarifa'} ({quote.discountPercent}%)
                  </span>
                  <strong className="tabular">
                    -{formatMoney(quote.discountAmountOriginal, quote.currency)}
                  </strong>
                </div>
              )}
              <div className="quote-line">
                <span>Subtotal</span>
                <strong className="tabular">{formatMoney(quote.subtotalOriginal, quote.currency)}</strong>
              </div>
              <div className="quote-line">
                <span>
                  IVA {quote.tariff.isTaxable ? `(${formatTaxPercent(quote.tariff.taxRate)})` : '(no aplica)'}
                </span>
                <strong className="tabular">{formatMoney(quote.taxOriginal, quote.currency)}</strong>
              </div>
              <div className="quote-line total">
                <span>Total {quote.currency}</span>
                <strong className="tabular">{formatMoney(quote.totalOriginal, quote.currency)}</strong>
              </div>
              <div className="quote-line total-nio">
                <span>Total en córdobas</span>
                <strong className="tabular">{formatMoney(quote.totalNio, 'NIO')}</strong>
              </div>
              <p className="quote-rate">
                Tasa de cambio: {quote.exchangeRateUsed} · fecha {quote.exchangeRateDate}
              </p>
            </div>
          )}
        </aside>
      </form>
    </Modal>
  );
}
