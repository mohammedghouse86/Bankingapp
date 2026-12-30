// Keycloak single sign-on (OpenID Connect, Authorization Code + PKCE).
// The button is shown only when ssoEnabled is set (public/config.js or VITE_SSO_ENABLED).
import { api, setSession } from './api';

const runtime = (typeof window !== 'undefined' && window.__KESTREL_CONFIG__) || {};
export const SSO_ENABLED = Boolean(runtime.ssoEnabled || import.meta.env.VITE_SSO_ENABLED === 'true');

const PENDING_KEY = 'kestrel.sso.pending';
const ERROR_KEY = 'kestrel.sso.error';
const FRESH_KEY = 'kestrel.sso.fresh';

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const redirectUri = () => `${window.location.origin}${window.location.pathname}`;

export function takeSsoError() {
  const msg = sessionStorage.getItem(ERROR_KEY);
  sessionStorage.removeItem(ERROR_KEY);
  return msg;
}

/** Makes the next sign-in ask for the password even if Keycloak still has a session. */
export function requireFreshSignIn() {
  try { localStorage.setItem(FRESH_KEY, '1'); } catch { /* storage unavailable */ }
}

/** Sends the browser to Keycloak. */
export async function startSso() {
  const cfg = (await api.ssoConfig()).data;
  const verifier = random(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = random(16);
  const nonce = random(16);
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, nonce, redirectUri: redirectUri() }));
  const url = new URL(cfg.authorizationEndpoint);
  url.search = new URLSearchParams({
    client_id: cfg.clientId, response_type: 'code', scope: cfg.scope, redirect_uri: redirectUri(),
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
    ...(localStorage.getItem(FRESH_KEY) ? { prompt: 'login' } : {}),
  }).toString();
  window.location.assign(url.toString());
}

/** Runs once at start-up: if Keycloak just sent the user back with ?code=..., finish the sign-in. */
export async function completeSsoIfPresent() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('state') || (!params.has('code') && !params.has('error'))) return;
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
  sessionStorage.removeItem(PENDING_KEY);
  const clean = () => window.history.replaceState(null, '', `${window.location.pathname}#/${pending ? '' : 'login'}`);
  try {
    if (!pending || pending.state !== params.get('state')) throw new Error('Single sign-on could not be verified. Please try again.');
    if (params.get('error')) throw new Error('Single sign-on was cancelled or refused.');
    const r = await api.ssoLogin({ code: params.get('code'), codeVerifier: pending.verifier, redirectUri: pending.redirectUri, nonce: pending.nonce });
    const { accessToken, user, permissions, customer } = r.data;
    setSession({ accessToken, user, permissions, customer });
    localStorage.removeItem(FRESH_KEY);
    clean();
  } catch (e) {
    sessionStorage.setItem(ERROR_KEY, e.message || 'Single sign-on failed.');
    window.history.replaceState(null, '', `${window.location.pathname}#/login`);
  }
}
