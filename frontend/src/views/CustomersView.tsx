import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type Customer, type CustomerInput } from '../api';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import {
  canManageCustomers,
  describeError,
  formatDate,
  formatMoney,
} from '../lib/format';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  INVALID_PHONE: 'Teléfono inválido. Usa 8 dígitos que inicien con 2, 5, 7 u 8, o el formato 505XXXXXXXX.',
  VALIDATION_ERROR: 'Revisa los campos del formulario.',
  CREDIT_FIELDS_FORBIDDEN: 'Solo un administrador puede modificar el crédito del cliente.',
  CUSTOMER_NOT_FOUND: 'El cliente ya no existe. Actualiza la lista.',
  PHONE_CONFLICT: 'Ese teléfono ya está registrado para otro cliente.',
  INVALID_CREDIT_LIMIT: 'El cupo de crédito no es un monto válido.',
  FORBIDDEN: 'Tu rol no permite esta acción.',
  ROLE_FORBIDDEN: 'Tu rol no permite esta acción.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

function formatPhone(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('505')) {
    return `+505 ${digits.slice(3, 7)} ${digits.slice(7)}`;
  }
  return phone;
}

export function CustomersView({
  token,
  role,
  onUnauthorized,
}: {
  token: string;
  role: string;
  onUnauthorized: () => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formCustomer, setFormCustomer] = useState<Customer | 'new' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canManage = canManageCustomers(role);
  const isAdmin = role === 'ADMIN';

  const loadCustomers = useCallback(
    async (term: string) => {
      setLoading(true);
      setError(null);
      try {
        const result = await api.listCustomers(token, term);
        setCustomers(result.customers);
        setTotal(result.total);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(describeError(err, ERROR_MESSAGES, 'No se pudieron cargar los clientes.'));
      } finally {
        setLoading(false);
      }
    },
    [token, onUnauthorized],
  );

  useEffect(() => {
    void loadCustomers(appliedSearch);
  }, [loadCustomers, appliedSearch]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedSearch(search.trim());
  }

  function handleSaved(customer: Customer, created: boolean) {
    setFormCustomer(null);
    setNotice(
      created
        ? `Cliente ${customer.fullName} registrado con código ${customer.code}.`
        : `El teléfono ya existía: se reutilizó el cliente ${customer.fullName} (${customer.code}) y solo se completaron datos vacíos.`,
    );
    window.setTimeout(() => setNotice(null), 4000);
    void loadCustomers(appliedSearch);
  }

  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Cartera de clientes</p>
          <h1>Clientes</h1>
          <p className="muted">
            Base global por WhatsApp. El alta reutiliza el teléfono existente sin sobrescribir datos ya validados.
          </p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={() => setFormCustomer('new')}>
            <Icon name="plus" size={18} />
            Nuevo cliente
          </button>
        )}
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
              placeholder="Buscar por nombre, teléfono, código, RUC o email…"
              aria-label="Buscar clientes"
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
                }}
              >
                Limpiar
              </button>
            )}
          </form>
          <button
            type="button"
            className="icon-button bordered"
            onClick={() => void loadCustomers(appliedSearch)}
            aria-label="Actualizar clientes"
            title="Actualizar"
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>

        {loading ? (
          <div className="loading-block">Cargando clientes…</div>
        ) : customers.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon">
              <Icon name="users" size={28} />
            </span>
            <h3>{appliedSearch ? 'Sin resultados para la búsqueda' : 'Todavía no hay clientes'}</h3>
            <p>
              {appliedSearch
                ? 'Prueba con otro nombre, teléfono o código de cliente.'
                : 'Registra el primer cliente para agilizar la creación de guías.'}
            </p>
            {canManage && !appliedSearch && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setFormCustomer('new')}>
                <Icon name="plus" size={16} />
                Registrar cliente
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Contacto</th>
                    <th>WhatsApp</th>
                    <th>Crédito</th>
                    <th>Registro</th>
                    {canManage && <th aria-label="Acciones" />}
                  </tr>
                </thead>
                <tbody>
                  {customers.map((customer) => (
                    <tr key={customer.id}>
                      <td>
                        <strong>{customer.fullName}</strong>
                        <span className="cell-sub">
                          {customer.code}
                          {customer.nationalIdOrRuc ? ` · ${customer.nationalIdOrRuc}` : ''}
                        </span>
                      </td>
                      <td>
                        <span className="contact-line">
                          <Icon name="phone" size={14} />
                          {formatPhone(customer.phone)}
                        </span>
                        {customer.email && <span className="cell-sub">{customer.email}</span>}
                      </td>
                      <td>
                        <span className={`badge ${customer.whatsappOptIn ? 'badge-success' : 'badge-neutral'}`}>
                          {customer.whatsappOptIn ? 'Con opt-in' : 'Sin opt-in'}
                        </span>
                      </td>
                      <td>
                        {customer.creditEnabled ? (
                          <>
                            <strong className="tabular">{formatMoney(customer.creditLimitNio, 'NIO')}</strong>
                            <span className="cell-sub">Crédito habilitado</span>
                          </>
                        ) : (
                          <span className="muted">Sin crédito</span>
                        )}
                      </td>
                      <td>{formatDate(customer.createdAt)}</td>
                      {canManage && (
                        <td className="cell-actions">
                          <button
                            type="button"
                            className="icon-button bordered"
                            onClick={() => setFormCustomer(customer)}
                            aria-label={`Editar ${customer.fullName}`}
                            title="Editar cliente"
                          >
                            <Icon name="edit" size={16} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="table-footer">
              <span>
                {appliedSearch
                  ? `${customers.length} de ${total} ${total === 1 ? 'cliente encontrado' : 'clientes encontrados'}`
                  : total > customers.length
                    ? `Mostrando ${customers.length} de ${total} clientes (refina la búsqueda para ver más)`
                    : `${total} ${total === 1 ? 'cliente' : 'clientes'} en total`}
              </span>
            </footer>
          </>
        )}
      </section>

      {formCustomer && (
        <CustomerFormModal
          token={token}
          isAdmin={isAdmin}
          customer={formCustomer === 'new' ? null : formCustomer}
          onClose={() => setFormCustomer(null)}
          onSaved={handleSaved}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

interface CustomerFormModalProps {
  token: string;
  isAdmin: boolean;
  customer: Customer | null;
  onClose: () => void;
  onSaved: (customer: Customer, created: boolean) => void;
  onUnauthorized: () => void;
}

function CustomerFormModal({
  token,
  isAdmin,
  customer,
  onClose,
  onSaved,
  onUnauthorized,
}: CustomerFormModalProps) {
  const [fullName, setFullName] = useState(customer?.fullName ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [email, setEmail] = useState(customer?.email ?? '');
  const [address, setAddress] = useState(customer?.address ?? '');
  const [nationalIdOrRuc, setNationalIdOrRuc] = useState(customer?.nationalIdOrRuc ?? '');
  const [fiscalName, setFiscalName] = useState(customer?.fiscalName ?? '');
  const [taxId, setTaxId] = useState(customer?.taxId ?? '');
  const [fiscalAddress, setFiscalAddress] = useState(customer?.fiscalAddress ?? '');
  const [whatsappOptIn, setWhatsappOptIn] = useState(customer?.whatsappOptIn ?? false);
  const [creditEnabled, setCreditEnabled] = useState(customer?.creditEnabled ?? false);
  const [creditLimitNio, setCreditLimitNio] = useState(customer?.creditLimitNio ?? '0.00');
  const [showFiscal, setShowFiscal] = useState(
    Boolean(customer?.fiscalName || customer?.taxId || customer?.fiscalAddress),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const payload: CustomerInput = {
      fullName: fullName.trim(),
      phone: phone.trim(),
      email: email.trim() || null,
      address: address.trim() || null,
      nationalIdOrRuc: nationalIdOrRuc.trim() || null,
      fiscalName: fiscalName.trim() || null,
      taxId: taxId.trim() || null,
      fiscalAddress: fiscalAddress.trim() || null,
      whatsappOptIn,
    };
    if (isAdmin) {
      payload.creditEnabled = creditEnabled;
      payload.creditLimitNio = creditLimitNio.trim() || '0.00';
    }
    try {
      if (customer) {
        const result = await api.updateCustomer(token, customer.id, payload);
        onSaved(result.customer, false);
      } else {
        const result = await api.createCustomer(token, payload);
        onSaved(result.customer, result.created);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo guardar el cliente.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={customer ? 'Editar cliente' : 'Nuevo cliente'}
      subtitle={
        customer
          ? `${customer.code} · actualiza solo los datos necesarios.`
          : 'El teléfono identifica al cliente de forma única en la base global.'
      }
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="customer-form" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Guardando…' : customer ? 'Guardar cambios' : 'Registrar cliente'}
          </button>
        </>
      }
    >
      <form id="customer-form" className="form-stack" onSubmit={handleSubmit}>
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <div className="form-section">
          <h3>Datos personales y contacto</h3>
          <div className="form-grid two">
            <div className="field">
              <label htmlFor="customer-name">Nombre completo *</label>
              <input
                id="customer-name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                minLength={2}
                maxLength={120}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="customer-phone">WhatsApp / teléfono *</label>
              <input
                id="customer-phone"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="8888 8888 o 50588888888"
                required
              />
              <span className="field-hint">8 dígitos que inicien con 2, 5, 7 u 8.</span>
            </div>
            <div className="field">
              <label htmlFor="customer-email">Email</label>
              <input
                id="customer-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="cliente@correo.com"
              />
            </div>
            <div className="field">
              <label htmlFor="customer-id">Cédula o RUC</label>
              <input
                id="customer-id"
                value={nationalIdOrRuc}
                onChange={(event) => setNationalIdOrRuc(event.target.value)}
                placeholder="001-010190-0001A"
              />
            </div>
            <div className="field field-full">
              <label htmlFor="customer-address">Dirección de entrega</label>
              <input
                id="customer-address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder="Barrio, calle, casa o punto de referencia"
                maxLength={200}
              />
            </div>
          </div>
        </div>

        <div className="form-section">
          <h3>Notificaciones</h3>
          <label className="checkbox-card">
            <input
              type="checkbox"
              checked={whatsappOptIn}
              onChange={(event) => setWhatsappOptIn(event.target.checked)}
            />
            <span>
              <strong>Cliente autoriza mensajes de WhatsApp</strong>
              <small>
                Opt-in explícito para avisos transaccionales de hitos. El rastreo por enlace sigue disponible sin opt-in.
              </small>
            </span>
          </label>
        </div>

        {isAdmin && (
          <div className="form-section">
            <h3>Línea de crédito</h3>
            <div className="form-grid two align-end">
              <label className="checkbox-card compact">
                <input
                  type="checkbox"
                  checked={creditEnabled}
                  onChange={(event) => setCreditEnabled(event.target.checked)}
                />
                <span>
                  <strong>Crédito habilitado</strong>
                  <small>Permite pago parcial y saldo a crédito dentro del cupo.</small>
                </span>
              </label>
              <div className="field">
                <label htmlFor="customer-credit">Cupo en córdobas (NIO)</label>
                <input
                  id="customer-credit"
                  inputMode="decimal"
                  value={creditLimitNio}
                  onChange={(event) => setCreditLimitNio(event.target.value)}
                  disabled={!creditEnabled}
                  placeholder="0.00"
                />
              </div>
            </div>
          </div>
        )}

        <div className="form-section">
          <button
            type="button"
            className="btn btn-link flush"
            onClick={() => setShowFiscal((value) => !value)}
          >
            {showFiscal ? 'Ocultar datos fiscales' : 'Agregar datos fiscales (opcional)'}
          </button>
          {showFiscal && (
            <div className="form-grid two section-top">
              <div className="field">
                <label htmlFor="customer-fiscal-name">Razón social</label>
                <input
                  id="customer-fiscal-name"
                  value={fiscalName}
                  onChange={(event) => setFiscalName(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="customer-tax-id">RUC / identificación fiscal</label>
                <input
                  id="customer-tax-id"
                  value={taxId}
                  onChange={(event) => setTaxId(event.target.value)}
                />
              </div>
              <div className="field field-full">
                <label htmlFor="customer-fiscal-address">Dirección fiscal</label>
                <input
                  id="customer-fiscal-address"
                  value={fiscalAddress}
                  onChange={(event) => setFiscalAddress(event.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
