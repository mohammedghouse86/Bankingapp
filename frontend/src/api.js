// The only place the website talks to the API: ten REST calls and three server-rendered pages.
const runtime = (typeof window !== 'undefined' && window.__KESTREL_CONFIG__) || {};
const API_URL = (runtime.apiUrl || import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const REST = `${API_URL}/api/v1`;
const SSR = `${API_URL}/ssr`;
const STORE_KEY = 'kestrel.session';

export class ApiError extends Error {
  constructor(status, body) {
    const err = (body && body.error) || {};
    super(err.message || (status === 0 ? 'Cannot reach the server. Check your connection.' : `Request failed (${status})`));
    this.status = status;
    this.code = err.code || (status === 0 ? 'NETWORK_ERROR' : 'ERROR');
    this.details = err.details;
  }

  /** Field-level messages from validation errors, keyed by field path. */
  get fieldErrors() {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(this.details.filter((d) => d && d.field).map((d) => [d.field, d.message]));
  }
}

let session = null;
try { session = JSON.parse(sessionStorage.getItem(STORE_KEY)); } catch { session = null; }
const listeners = new Set();

export function getSession() { return session; }
export function setSession(next) {
  session = next;
  try {
    if (next) sessionStorage.setItem(STORE_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(STORE_KEY);
  } catch { /* storage unavailable (private mode) - keep in memory */ }
  listeners.forEach((fn) => fn(next));
}
export function onSessionChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function qs(params) {
  const entries = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
}

async function call(method, url, { body, headers } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (session && session.accessToken) h.Authorization = `Bearer ${session.accessToken}`;
  let res;
  try {
    res = await fetch(url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, null);
  }
  if (res.ok) return res;
  if (res.status === 401 && session) setSession(null);
  throw new ApiError(res.status, await res.json().catch(() => null));
}

const json = async (...args) => (await call(...args)).json();
const html = async (...args) => (await call(...args)).text();

export const api = {
  ssoConfig: () => json('GET', `${REST}/auth/sso/config`),
  ssoLogin: (body) => json('POST', `${REST}/auth/sso/login`, { body }),
  logout: () => json('POST', `${REST}/auth/logout`),
  me: () => json('GET', `${REST}/auth/me`),
  accounts: (params) => json('GET', `${REST}/accounts${qs(params)}`),
  account: (id) => json('GET', `${REST}/accounts/${id}`),
  transactions: (params) => json('GET', `${REST}/transactions${qs(params)}`),
  transfer: (body, key) => json('POST', `${REST}/transfers/own`, { body, headers: { 'Idempotency-Key': key } }),
  customers: (params) => json('GET', `${REST}/customers${qs(params)}`),
  customer: (id) => json('GET', `${REST}/customers/${id}`),
  dashboardPage: () => html('GET', `${SSR}/dashboard`),
  statementPage: (id, from, to) => html('GET', `${SSR}/accounts/${id}/statement${qs({ from, to })}`),
  receiptPage: (id) => html('GET', `${SSR}/transactions/${id}/receipt`),
};
