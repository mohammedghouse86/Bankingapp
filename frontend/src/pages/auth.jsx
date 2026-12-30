import { useState } from 'react';
import { SSO_ENABLED, startSso, takeSsoError } from '../sso';
import { ShieldCheck } from 'lucide-react';
import { Alert, Button } from '../ui';

function AuthShell({ children }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <div className="brand" style={{ padding: 0 }}><div className="brand-mark">K</div><div>Kestrel Bank<small>Simulated core banking</small></div></div>
        <div>
          <h2>Banking that keeps up with you.</h2>
          <p>Accounts, transfers and statements in one place. This is a simulated environment built for authorized security testing — every customer and transaction is fictional.</p>
        </div>
        <div className="row" style={{ color: '#c3d3e8', fontSize: 13 }}><ShieldCheck size={16} />Single sign-on · Role-based access</div>
      </aside>
      <main className="auth-main"><div className="auth-box">{children}</div></main>
    </div>
  );
}

export function Login() {
  const [error, setError] = useState(() => takeSsoError());
  const [busy, setBusy] = useState(false);
  const onSso = async () => {
    setBusy(true);
    setError(null);
    try { await startSso(); } catch (e) { setError(e.message || 'Single sign-on is not available.'); setBusy(false); }
  };
  return (
    <AuthShell>
      <h1>Sign in</h1>
      <p className="muted" style={{ marginTop: 4 }}>Staff and customers use the same sign-in.</p>
      <div className="form" style={{ marginTop: 20 }}>
        <Alert>{error}</Alert>
        {SSO_ENABLED
          ? <Button type="button" loading={busy} className="btn-block" onClick={onSso}>Sign in with Keycloak SSO</Button>
          : <Alert>Sign-in is currently switched off.</Alert>}
      </div>
    </AuthShell>
  );
}
