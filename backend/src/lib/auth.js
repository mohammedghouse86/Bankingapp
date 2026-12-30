const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { db } = require('../store');
const { ApiError, unauthorized, forbidden } = require('./errors');
const { hasPermission } = require('./permissions');
const { audit } = require('./audit');

const JWT_OPTS = { issuer: 'kestrel-bank', audience: 'kestrel-bank-api' };

/** Starts a session. `ssoRefreshToken` stays on the server; sign-out uses it to end the Keycloak session too. */
function createSession(user, ssoRefreshToken) {
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.expiresAt > now);
  const session = { id: crypto.randomUUID(), userId: user.id, ssoRefreshToken: ssoRefreshToken || null, expiresAt: now + config.accessTokenTtlSec * 1000 };
  db.sessions.push(session);
  const accessToken = jwt.sign({ role: user.role, sid: session.id }, config.jwtSecret, {
    ...JWT_OPTS, subject: String(user.id), algorithm: 'HS256', expiresIn: config.accessTokenTtlSec,
  });
  return { accessToken, tokenType: 'Bearer', expiresIn: config.accessTokenTtlSec };
}

/** Ends a session: its access token stops working immediately. */
function endSession(session) {
  db.sessions = db.sessions.filter((s) => s !== session);
}

/** Express middleware: requires a valid bearer access token of a live session. */
function authenticate(req, res, next) {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  let claims;
  try {
    claims = jwt.verify(token, config.jwtSecret, { ...JWT_OPTS, algorithms: ['HS256'] });
  } catch (e) {
    const expired = e.name === 'TokenExpiredError';
    throw new ApiError(401, expired ? 'TOKEN_EXPIRED' : 'UNAUTHORIZED', expired ? 'Access token expired' : 'Invalid access token');
  }
  const session = db.sessions.find((s) => s.id === claims.sid);
  if (!session || String(session.userId) !== claims.sub) throw unauthorized('Session is no longer valid');
  const user = db.users.find((u) => u.id === session.userId);
  if (!user || user.status !== 'active') throw unauthorized('Account is not active');
  req.user = user;
  req.session = session;
  return next();
}

/** Permission gate. Accepts a permission or an array meaning "any of". */
function requirePermission(perms) {
  const list = Array.isArray(perms) ? perms : [perms];
  return (req, res, next) => {
    if (list.some((p) => hasPermission(req.user, p))) return next();
    audit(req, { action: 'authz.denied', outcome: 'denied' });
    throw forbidden();
  };
}

module.exports = { createSession, endSession, authenticate, requirePermission };
