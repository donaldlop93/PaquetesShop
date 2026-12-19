import { useState, type FormEvent } from 'react';
import { api, type LoginResponse } from './api';
import { Icon } from './components/Icon';
import { describeError } from './lib/format';

const LOGIN_ERRORS: Record<string, string> = {
  CREDENTIALS_INVALID: 'Credenciales inválidas. Revisa tu usuario o contraseña.',
  TOO_MANY_REQUESTS: 'Demasiados intentos. Espera unos minutos antes de volver a intentar.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  NO_ACTIVE_BRANCH: 'No hay una sucursal activa asignada a tu usuario.',
  VALIDATION_ERROR: 'Revisa los datos ingresados.',
};

export function LoginPage({ onLogin }: { onLogin: (session: LoginResponse) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = await api.login(identifier.trim(), password);
      onLogin(session);
    } catch (err) {
      setError(describeError(err, LOGIN_ERRORS, 'No se pudo iniciar sesión. Intenta de nuevo.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="brand-lockup light">
          <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" className="brand-logo" />
          <div>
            <strong>Paquetes Jinotega</strong>
            <span>Operación integral</span>
          </div>
        </div>
        <div className="login-brand-copy">
          <p className="eyebrow light">Plataforma empresarial</p>
          <h1>Controla cada paquete, pago y sucursal en un solo lugar.</h1>
          <p>
            Gestión de guías, clientes, cobros y contabilidad bimoneda con trazabilidad completa
            para la operación diaria.
          </p>
        </div>
        <ul className="login-feature-list">
          <li>
            <Icon name="package" size={20} />
            Guías con tarifas, descuentos y peso verificado
          </li>
          <li>
            <Icon name="cash" size={20} />
            Caja, pagos mixtos y crédito controlado
          </li>
          <li>
            <Icon name="chart" size={20} />
            Contabilidad y reportes por sucursal
          </li>
        </ul>
        <p className="login-footnote">Acceso restringido a personal autorizado</p>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-card-heading">
            <span className="eyebrow">Bienvenido</span>
            <h1>Iniciar sesión</h1>
            <p className="muted">Ingresa con las credenciales asignadas a tu cuenta.</p>
          </div>
          <form onSubmit={handleSubmit} className="form-stack">
            <div className="field">
              <label htmlFor="identifier">Email o usuario</label>
              <input
                id="identifier"
                name="identifier"
                autoComplete="username"
                placeholder="usuario@paquetes.local"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="password">Contraseña</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            {error && (
              <p className="alert alert-error" role="alert">
                <Icon name="alert" size={16} />
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? 'Ingresando…' : 'Entrar al sistema'}
            </button>
          </form>
          <p className="login-help muted">
            ¿Problemas para acceder? Contacta al administrador de tu sucursal.
          </p>
        </div>
      </section>
    </main>
  );
}

