/*
 * Sign-in and sign-out through Keycloak (OpenID Connect, Authorization Code + PKCE).
 *
 * The browser sends the user to Keycloak, receives a one-time code and posts it
 * here with the PKCE verifier. The backend exchanges the code, verifies the ID
 * token against Keycloak's published keys and signs the person in as the existing
 * Kestrel user with the same (verified) email. No account is created
 * automatically and the Keycloak role is never trusted.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { route } = require('../lib/registry');
const { db, findById } = require('../store');
const { z } = require('../lib/schemas');
const ser = require('../lib/serializers');
const { ApiError, unauthorized } = require('../lib/errors');
const { nowIso } = require('../lib/util');
const { createSession, endSession } = require('../lib/auth');
const { permissionsFor } = require('../lib/permissions');
const { audit } = require('../lib/audit');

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

const postForm = (url, fields) => {
  const body = new URLSearchParams({ client_id: sso.clientId, ...fields });
  if (sso.clientSecret) body.set('client_secret', sso.clientSecret);
  return getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
};

function assertEnabled() {
  if (!sso.enabled) throw new ApiError(503, 'SSO_DISABLED', 'Single sign-on is not configured');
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

function mePayload(user) {
  const out = { user: ser.user(user), permissions: permissionsFor(user.role) };
  if (user.role === 'customer') {
    const c = findById('customers', user.customerId);
    out.customer = c ? ser.customer(c, user) : null;
  }
  return out;
}

// REST 1
route({
  method: 'get', path: '/auth/sso/config', auth: false,
  handler: (req, res) => {
    assertEnabled();
    res.json({ data: { provider: 'keycloak', authorizationEndpoint: `${sso.issuer}/protocol/openid-connect/auth`, clientId: sso.clientId, scope: 'openid email profile' } });
  },
});

// REST 2
route({
  method: 'post', path: '/auth/sso/login', auth: false,
  body: z.object({
    code: z.string().min(1).max(2000),
    codeVerifier: z.string().min(43).max(128),
    redirectUri: z.string().url().max(500),
    nonce: z.string().min(1).max(200).optional(),
  }).strict(),
  handler: async (req, res) => {
    assertEnabled();
    const { code, codeVerifier, redirectUri, nonce } = req.v.body;
    if (!sso.redirectUris.includes(redirectUri)) {
      audit(req, { action: 'auth.sso_failed', outcome: 'denied', details: { reason: 'redirect_uri_not_allowed' } });
      throw new ApiError(400, 'SSO_REDIRECT_NOT_ALLOWED', 'This redirect address is not allowed for single sign-on');
    }
    let tokenRes;
    try {
      tokenRes = await postForm(`${BASE}/token`, { grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: redirectUri });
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
      audit(req, { action: 'auth.sso_failed', outcome: 'denied', details: { reason: 'no_matching_user' } });
      throw new ApiError(403, 'SSO_NO_ACCOUNT', 'No Kestrel Bank account matches this single sign-on identity. Contact your branch.');
    }
    if (user.status !== 'active') {
      audit(req, { action: 'auth.sso_failed', entityType: 'user', entityId: user.id, outcome: 'denied', details: { reason: 'inactive' } });
      throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account is disabled. Please contact your branch.');
    }
    user.lastLoginAt = nowIso();
    req.user = user;
    const tokens = createSession(user, tokenRes.body.refresh_token);
    audit(req, { action: 'auth.login', entityType: 'user', entityId: user.id });
    res.json({ data: { ...tokens, ...mePayload(user) } });
  },
});

// REST 3: ends the Kestrel session (its token stops working at once) and the Keycloak session behind it.
route({
  method: 'post', path: '/auth/logout',
  handler: async (req, res) => {
    const { ssoRefreshToken } = req.session;
    endSession(req.session);
    let ssoSessionEnded = false;
    if (ssoRefreshToken) {
      try {
        ssoSessionEnded = (await postForm(`${BASE}/logout`, { refresh_token: ssoRefreshToken })).ok;
      } catch { /* Keycloak unreachable: the Kestrel session is over either way */ }
    }
    audit(req, { action: 'auth.logout', entityType: 'user', entityId: req.user.id, details: { ssoSessionEnded } });
    res.json({ data: { message: 'Signed out', ssoSessionEnded } });
  },
});

// REST 4
route({ method: 'get', path: '/auth/me', handler: (req, res) => res.json({ data: mePayload(req.user) }) });
