import { Component } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Compass, Lock } from 'lucide-react';
import { AuthProvider, useAuth } from './auth';
import { Layout } from './layout';
import { EmptyState, ErrorState, Loading, ToastProvider, Button } from './ui';
import { Login } from './pages/auth';
import { AccountDetail, AccountsList } from './pages/accounts';
import { CustomerDetail, CustomersList } from './pages/customers';
import { Receipt, TransactionsList, Transfer } from './pages/transactions';
import { Dashboard } from './pages/dashboard';

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 40 }}>
          <ErrorState error={{ message: 'The page crashed unexpectedly. Reload to continue.' }} />
          <div className="row" style={{ justifyContent: 'center' }}><Button onClick={() => window.location.reload()}>Reload</Button></div>
        </div>
      );
    }
    return this.props.children;
  }
}

function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <Loading label="Restoring your session…" />;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function PublicOnly({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <Loading />;
  return user ? <Navigate to="/" replace /> : children;
}

/** Permission guard for pages; the API enforces the same rules server-side. */
function Guard({ perm, children }) {
  const { can } = useAuth();
  return can(perm) ? children : <EmptyState icon={Lock} title="Access denied" message="Your role does not have access to this page." />;
}

function NotFound() {
  return <EmptyState icon={Compass} title="Page not found" message="The page you are looking for does not exist." action={<Button onClick={() => { window.location.hash = '#/'; }}>Go to dashboard</Button>} />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <HashRouter>
            <Routes>
              <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
              <Route element={<RequireAuth><Layout /></RequireAuth>}>
                <Route index element={<Dashboard />} />
                <Route path="customers" element={<Guard perm="customers:read"><CustomersList /></Guard>} />
                <Route path="customers/:id" element={<Guard perm="customers:read"><CustomerDetail /></Guard>} />
                <Route path="accounts" element={<AccountsList />} />
                <Route path="accounts/:id" element={<AccountDetail />} />
                <Route path="transactions" element={<TransactionsList />} />
                <Route path="transactions/:id" element={<Receipt />} />
                <Route path="transfer" element={<Guard perm="portal:transfer"><Transfer /></Guard>} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </HashRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
