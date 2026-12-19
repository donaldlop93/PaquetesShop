import { useState, type FormEvent } from 'react';
import { ApiError, login, type LoginResponse } from './api';

const ERROR_MESSAGES: Record<string, string> = {
  CREDENTIALS_INVALID: 'Credenciales inválidas.',
  TOO_MANY_REQUESTS: 'Demasiados intentos. Espera unos minutos.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal seleccionada.',
  NO_ACTIVE_BRANCH: 'No hay una sucursal activa asignada a tu usuario.',
  VALIDATION_ERROR: 'Revisa los datos ingresados.',
};

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return ERROR_MESSAGES[error.code] ?? 'No se pudo iniciar sesión. Intenta de nuevo.';
  }
  return 'No se pudo conectar con el servidor.';
}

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
      const session = await login(identifier.trim(), password);
      onLogin(session);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <p className="eyebrow">Paquetes Jinotega</p>
        <h1>Iniciar sesión</h1>
        <p className="muted">Sistema Integral de Paquetería, RRHH y Contabilidad</p>
        <form onSubmit={handleSubmit} className="auth-form">
          <label htmlFor="identifier">Email o usuario</label>
          <input
            id="identifier"
            name="identifier"
            autoComplete="username"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            required
          />
          <label htmlFor="password">Contraseña</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" disabled={submitting}>
            {submitting ? 'Ingresando…' : 'Iniciar sesión'}
          </button>
        </form>
      </section>
    </main>
  );
}

export function HomePage({ session, onLogout }: { session: LoginResponse; onLogout: () => void }) {
  const [branchId, setBranchId] = useState(() => {
    const preferred = session.branches.find((branch) => branch.isMain) ?? session.branches[0];
    return preferred?.id ?? '';
  });
  const activeBranch = session.branches.find((branch) => branch.id === branchId);

  return (
    <main className="home-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Paquetes Jinotega</p>
          <h1>Hola, {session.user.fullName}</h1>
        </div>
        <button type="button" className="secondary" onClick={onLogout}>
          Cerrar sesión
        </button>
      </header>
      <section className="card">
        <h2>Tu sesión</h2>
        <p>
          Rol: <strong>{session.user.role}</strong>
        </p>
        <p>
          Usuario: <strong>{session.user.username}</strong>
        </p>
        <label htmlFor="branch">Sucursal activa (solo lectura en esta fase)</label>
        <select id="branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
          {session.branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name} ({branch.code}){branch.isMain ? ' · Principal' : ''}
            </option>
          ))}
        </select>
        {activeBranch && (
          <p className="muted">
            Sesión iniciada en {activeBranch.name}. Los módulos operativos se habilitan en las
            siguientes fases.
          </p>
        )}
      </section>
    </main>
  );
}
