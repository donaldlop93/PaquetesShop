import { useState, type FormEvent } from 'react';
import { api, type LoginResponse } from './api';
import { Icon } from './components/Icon';
import { describeError } from './lib/format';

const LOGIN_ERRORS: Record<string, string> = {
  CREDENTIALS_INVALID: 'Credenciales invÃ¡lidas. Revisa tu usuario o contraseÃ±a.',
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
      setError(describeError(err, LOGIN_ERRORS, 'No se pudo iniciar sesiÃ³n. Intenta de nuevo.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="brand-lockup light">
          <img src="/logo-paquetes.svg" alt="Paquetes Jinotega" className="brand-logo" />
          <div>
            <strong>Paquetes Jinotega</strong>
            <span>OperaciÃ³n integral</span>
          </div>
        </div>
        <div className="login-brand-copy">
          <p className="eyebrow light">Plataforma empresarial</p>
          <h1>Controla cada paquete, pago y sucursal en un solo lugar.</h1>
          <p>
            GestiÃ³n de guÃ­as, clientes, cobros y contabilidad bimoneda con trazabilidad completa
            para la operaciÃ³n diaria.
          </p>
        </div>
        <ul className="login-feature-list">
          <li>
            <Icon name="package" size={20} />
            GuÃ­as con tarifas, descuentos y peso verificado
          </li>
          <li>
            <Icon name="cash" size={20} />
            Caja, pagos mixtos y crÃ©dito controlado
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
            <h1>Iniciar sesiÃ³n</h1>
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
              <label htmlFor="password">ContraseÃ±a</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢"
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
              {submitting ? 'Ingresandoâ€¦' : 'Entrar al sistema'}
            </button>
          </form>
          <p className="login-help muted">
            Â¿Problemas para acceder? Contacta al administrador de tu sucursal.
          </p>
        </div>
      </section>
    </main>
  );
}

