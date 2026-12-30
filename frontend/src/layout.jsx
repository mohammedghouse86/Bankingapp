import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeftRight, Gauge, Landmark, LogOut, Menu, ScrollText, Users, Wallet } from 'lucide-react';
import { useAuth } from './auth';
import { initials, label } from './ui';

function navFor({ can, isCustomer }) {
  return [
    { to: '/', label: 'Dashboard', icon: Gauge, end: true },
    can('customers:read') && { to: '/customers', label: 'Customers', icon: Users },
    { to: '/accounts', label: isCustomer ? 'My accounts' : 'Accounts', icon: Wallet },
    can('portal:transfer') && { to: '/transfer', label: 'Transfer money', icon: ArrowLeftRight },
    { to: '/transactions', label: 'Transactions', icon: ScrollText },
  ].filter(Boolean);
}

export function Layout() {
  const auth = useAuth();
  const { user, logout } = auth;
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => { setOpen(false); setMenu(false); }, [location.pathname]);
  useEffect(() => {
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const doLogout = async () => { setLeaving(true); await logout(); navigate('/login'); };

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand"><div className="brand-mark">K</div><div>Kestrel Bank<small>{user.role === 'customer' ? 'Online banking' : 'Staff portal'}</small></div></div>
        <div className="nav-section">
          <div className="nav-label">Banking</div>
          {navFor(auth).map((it) => (
            <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}><it.icon size={17} />{it.label}</NavLink>
          ))}
        </div>
        <div className="sidebar-foot">Simulated environment for authorized security testing. All data is fictional.</div>
      </aside>
      <div className={`scrim ${open ? 'open' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="main">
        <div className="demo-banner">Demo environment — data resets when the server restarts. No real money moves.</div>
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <div className="row muted" style={{ fontSize: 13 }}>
            {user.branchName && <><Landmark size={15} />{user.branchName}</>}
          </div>
          <div className="spacer" />
          <div className="dropdown" ref={menuRef}>
            <button type="button" className="user-chip" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <span className="avatar">{initials(user.firstName, user.lastName)}</span>
              <span className="who"><b>{user.firstName} {user.lastName}</b><span>{label(user.role)}</span></span>
            </button>
            {menu && (
              <div className="dropdown-menu" role="menu">
                <div style={{ padding: '8px 10px' }} className="subtle">{user.email}</div>
                <button type="button" role="menuitem" disabled={leaving} onClick={doLogout}><LogOut size={16} />{leaving ? 'Signing out…' : 'Sign out'}</button>
              </div>
            )}
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
