import { useState } from 'react';
import type { LoginResponse } from './api';
import { HomePage, LoginPage } from './pages';

export function App() {
  const [session, setSession] = useState<LoginResponse | null>(null);

  if (!session) {
    return <LoginPage onLogin={setSession} />;
  }
  return <HomePage session={session} onLogout={() => setSession(null)} />;
}
