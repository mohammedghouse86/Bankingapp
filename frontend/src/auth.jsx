import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getSession, onSessionChange, setSession } from './api';
import { requireFreshSignIn } from './sso';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState(() => {
    const s = getSession();
    return { user: s ? s.user : null, permissions: s ? s.permissions : [], customer: s ? s.customer : null, ready: !s };
  });

  // Re-validate a stored session on load (the server may have restarted/reset).
  useEffect(() => {
    if (!getSession()) return;
    api.me()
      .then((r) => {
        setSession({ ...getSession(), ...r.data });
        setState({ user: r.data.user, permissions: r.data.permissions, customer: r.data.customer || null, ready: true });
      })
      .catch(() => { setSession(null); setState({ user: null, permissions: [], customer: null, ready: true }); });
  }, []);

  useEffect(() => onSessionChange((s) => {
    if (!s) setState({ user: null, permissions: [], customer: null, ready: true });
  }), []);

  // Ends the session on the server (and in Keycloak), then locally. If Keycloak could not
  // be told, the next sign-in asks for the password again instead of reusing its session.
  const logout = useCallback(async () => {
    let ended = false;
    try { ended = (await api.logout()).data.ssoSessionEnded; } catch { /* session was already gone */ }
    if (!ended) requireFreshSignIn();
    setSession(null);
  }, []);

  const value = useMemo(() => ({
    ...state,
    logout,
    can: (...perms) => perms.some((p) => state.permissions.includes(p)),
    role: state.user ? state.user.role : null,
    isCustomer: state.user && state.user.role === 'customer',
    isStaff: state.user && state.user.role !== 'customer',
  }), [state, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
