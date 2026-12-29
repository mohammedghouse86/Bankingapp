import { useState } from 'react';
import { SSO_ENABLED, startSso, takeSsoError } from '../sso';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { Alert, Button, Field, useForm, useToast } from '../ui';

function AuthShell({ children }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <div className="brand" style={{ padding: 0 }}><div className="brand-mark">K</div><div>Kestrel Bank<small>Simulated core banking</small></div></div>
        <div>
          <h2>Banking that keeps up with you.</h2>
          <p>Accounts, transfers, approvals and branch operations in one secure platform. This is a simulated environment built for authorized security testing — every customer and transaction is fictional.</p>
        </div>
        <div className="row" style={{ color: '#c3d3e8', fontSize: 13 }}><ShieldCheck size={16} />Role-based access · Step-up authentication · Full audit trail</div>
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

export function ForgotPassword() {
  const [sent, setSent] = useState(false);
  const f = useForm({ email: '' });
  const onSubmit = f.submit(async (v) => { await api.post('/auth/forgot-password', { email: v.email }); setSent(true); });
  return (
    <AuthShell>
      <h1>Reset your password</h1>
      {sent ? (
        <div className="stack" style={{ marginTop: 16 }}>
          <Alert type="success">If that email is registered, a reset link has been sent. In this simulated environment, emails are delivered to the administrator&apos;s email outbox (Security &amp; network → Email outbox).</Alert>
          <Link to="/reset-password">I have a reset token</Link>
          <Link to="/login">Back to sign in</Link>
        </div>
      ) : (
        <form className="form" onSubmit={onSubmit} style={{ marginTop: 20 }}>
          <Field label="Email" error={f.errors.email}><input type="email" className="input" value={f.values.email} onChange={f.set('email')} required /></Field>
          <Alert>{f.formError}</Alert>
          <Button type="submit" loading={f.busy} className="btn-block">Send reset link</Button>
          <Link to="/login" style={{ textAlign: 'center' }}>Back to sign in</Link>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const f = useForm({ token: params.get('token') || '', newPassword: '', confirm: '' });
  const onSubmit = f.submit(async (v) => {
    if (v.newPassword !== v.confirm) throw new Error('Passwords do not match');
    await api.post('/auth/reset-password', { token: v.token.trim(), newPassword: v.newPassword });
    toast.success('Password reset', 'Sign in with your new password.');
    navigate('/login', { replace: true });
  });
  return (
    <AuthShell>
      <h1>Choose a new password</h1>
      <form className="form" onSubmit={onSubmit} style={{ marginTop: 20 }}>
        <Field label="Reset token" error={f.errors.token}><input className="input mono" value={f.values.token} onChange={f.set('token')} required /></Field>
        <Field label="New password" error={f.errors.newPassword} hint="10+ characters with upper, lower, number and symbol"><input type="password" className="input" autoComplete="new-password" value={f.values.newPassword} onChange={f.set('newPassword')} required /></Field>
        <Field label="Confirm new password"><input type="password" className="input" autoComplete="new-password" value={f.values.confirm} onChange={f.set('confirm')} required /></Field>
        <Alert>{f.formError}</Alert>
        <Button type="submit" loading={f.busy} className="btn-block">Reset password</Button>
        <Link to="/login" style={{ textAlign: 'center' }}>Back to sign in</Link>
      </form>
    </AuthShell>
  );
}
