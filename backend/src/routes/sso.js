/*
 * Keycloak single sign-on (OpenID Connect, Authorization Code + PKCE).
 *
 * Registered only when OIDC_ISSUER and OIDC_CLIENT_ID are set (see config.sso).
 * The browser sends the user to Keycloak, receives a one-time code, and posts it
 * here with the PKCE verifier. The backend exchanges the code, verifies the ID
 * token against Keycloak's published keys and signs the person in as the existing
 * Kestrel user with the same (verified) email. After that, tokens, roles and
 * permissions are exactly the same as for a password sign-in. No account is
 * created automatically and the Keycloak role is never trusted.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { route } = require('../lib/registry');
const { db } = require('../store');
const s = require('../lib/schemas');
const { z } = s;
const { ApiError, unauthorized } = require('../lib/errors');
const { nowIso } = require('../lib/util');
const { createSession, adminIpAllowed } = require('../lib/auth');
const { audit } = require('../lib/audit');
const { mePayload } = require('./auth');

const TAG = 'Authentication';
const sso = config.sso;
const BASE = `${sso.internalIssuer}/protocol/openid-connect`;

let jwksCache = { keys: null, at: 0 };

async function getJson(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, body };
}

async function signingKey(kid, force) {
  if (force || !jwksCache.keys || Date.now() - jwksCache.at > 10 * 60 * 1000) {
    const r = await getJson(`${BASE}/certs`);
    if (!r.ok || !r.body || !Array.isArray(r.body.keys)) throw new ApiError(502, 'SSO_UNAVAILABLE', 'Cannot reach the single sign-on service');
    jwksCache = { keys: r.body.keys, at: Date.now() };
  }
  const jwk = jwksCache.keys.find((k) => k.kid === kid && (!k.use || k.use === 'sig'));
  if (!jwk && !force) return signingKey(kid, true);
  if (!jwk) throw unauthorized('Single sign-on token was signed with an unknown key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

async function verifyIdToken(idToken, nonce) {
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || !decoded.header || !decoded.header.kid) throw unauthorized('Single sign-on token is not valid');
  const key = await signingKey(decoded.header.kid);
  let claims;
  try {
    claims = jwt.verify(idToken, key, { algorithms: ['RS256', 'ES256'], issuer: sso.issuer, audience: sso.clientId });
  } catch {
    throw unauthorized('Single sign-on token is not valid');
  }
  if (nonce && claims.nonce !== nonce) throw unauthorized('Single sign-on token is not valid');
  return claims;
}

route({
  method: 'get', path: '/auth/sso/config', tag: TAG, auth: false,
  summary: 'Single sign-on (Keycloak) settings for the sign-in page',
  description: 'Public. Returns the Keycloak authorization URL and client id the browser needs to start the sign-in. Only present when single sign-on is enabled.',
  handler: (req, res) => {
    res.json({ data: { provider: 'keycloak', authorizationEndpoint: `${sso.issuer}/protocol/openid-connect/auth`, clientId: sso.clientId, scope: 'openid email profile' } });
  },
});

route({
  method: 'post', path: '/auth/sso/login', tag: TAG, auth: false,
  summary: 'Sign in with a Keycloak authorization code',
  description: 'Exchanges the one-time code (with its PKCE verifier) at Keycloak, verifies the ID token, and returns the same tokens as /auth/login for the Kestrel user with the same verified email.',
  body: z.object({
    code: z.string().min(1).max(2000),
    codeVerifier: z.string().min(43).max(128),
    redirectUri: z.string().url().max(500),
    nonce: z.string().min(1).max(200).optional(),
  }).strict(),
  response: 'LoginResponse',
  handler: async (req, res) => {
    const { code, codeVerifier, redirectUri, nonce } = req.v.body;
    if (!sso.redirectUris.includes(redirectUri)) {
      audit(req, { action: 'auth.sso_failed', outcome: 'denied', details: { reason: 'redirect_uri_not_allowed' } });
      throw new ApiError(400, 'SSO_REDIRECT_NOT_ALLOWED', 'This redirect address is not allowed for single sign-on');
    }
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: redirectUri, client_id: sso.clientId });
    if (sso.clientSecret) form.set('client_secret', sso.clientSecret);
    let tokenRes;
    try {
      tokenRes = await getJson(`${BASE}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    } catch {
      throw new ApiError(502, 'SSO_UNAVAILABLE', 'Cannot reach the single sign-on service');
    }
    if (!tokenRes.ok || !tokenRes.body || !tokenRes.body.id_token) {
      audit(req, { action: 'auth.sso_failed', outcome: 'failure', details: { reason: 'code_exchange_failed' } });
      throw unauthorized('Single sign-on failed. Please try again.');
    }
    const claims = await verifyIdToken(tokenRes.body.id_token, nonce);
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || claims.email_verified !== true) {
      audit(req, { action: 'auth.sso_failed', outcome: 'denied', details: { reason: 'email_not_verified' } });
      throw new ApiError(403, 'SSO_EMAIL_NOT_VERIFIED', 'Your single sign-on account has no verified email address');
    }
    const user = db.users.find((u) => u.email === email);
    if (!user) {
      audit(req, { action: 'auth.sso_failed', outcome: 'denied', details: { reason: 'no_matching_user', email } });
      throw new ApiError(403, 'SSO_NO_ACCOUNT', 'No Kestrel Bank account matches this single sign-on identity. Contact your branch.');
    }
    if (user.status !== 'active') {
      audit(req, { action: 'auth.sso_failed', entityType: 'user', entityId: user.id, outcome: 'denied', details: { reason: 'inactive' } });
      throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account is disabled. Please contact your branch.');
    }
    if (user.role === 'super_admin' && db.network.adminIpEnforcement === 'enforce' && !adminIpAllowed(req.ip)) {
      audit(req, { action: 'security.admin_ip_blocked', entityType: 'user', entityId: user.id, outcome: 'denied', riskLevel: 'high', details: { ip: req.ip } });
      throw new ApiError(403, 'ADMIN_IP_NOT_ALLOWED', 'Administrative access is not permitted from this network');
    }
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    user.lastLoginAt = nowIso();
    req.user = user;
    const tokens = createSession(user, req);
    audit(req, { action: 'auth.login', entityType: 'user', entityId: user.id, details: { method: 'sso' } });
    res.json({ data: { ...tokens, ...mePayload(user) } });
  },
});
