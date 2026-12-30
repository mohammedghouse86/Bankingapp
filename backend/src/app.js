const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const store = require('./store');
const { ApiError } = require('./lib/errors');
const { router, routes, isDeclared } = require('./lib/registry');

// Route modules register themselves with the registry on require.
require('./routes/auth');
require('./routes/accounts');
require('./routes/transactions');
require('./routes/customers');
require('./routes/ssr');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

  const fail = (req, res, status, code, message, details) => res.status(status).json({ error: { code, message, details, requestId: req.id } });
  const notFound = (req, res) => fail(req, res, 404, 'NOT_FOUND', 'Not found');

  app.use((req, res, next) => {
    req.id = crypto.randomUUID();
    res.set('X-Request-Id', req.id);
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: { useDefaults: false, directives: { 'default-src': ["'none'"], 'style-src': ["'unsafe-inline'"], 'base-uri': ["'none'"], 'form-action': ["'none'"], 'frame-ancestors': ["'none'"] } },
  }));
  app.use(rateLimit({
    windowMs: config.rateLimit.windowMs, limit: config.rateLimit.max, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => fail(req, res, 429, 'RATE_LIMITED', 'Too many requests, please slow down'),
  }));

  // The host's own liveness check calls the process directly. Public traffic always
  // arrives through the host's proxy, which adds X-Forwarded-For, so from the
  // internet this path is the same 404 as any other undeclared one.
  app.use((req, res, next) => (config.isProd && req.method === 'GET' && req.path === '/health' && !req.get('x-forwarded-for') ? res.end('ok') : next()));

  // Allowlist: anything that is not one of the declared endpoints gets the same
  // plain 404, before CORS, body parsing or authentication.
  app.use((req, res, next) => (isDeclared(req) ? next() : notFound(req, res)));

  app.use(cors({
    // Non-browser clients (no Origin) are allowed; browsers only from the allowlist.
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin) || config.corsOrigins.includes('*')),
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replay'],
    maxAge: 600,
  }));
  app.use(express.json({ limit: '64kb', strict: true }));
  app.use(router);
  app.use(notFound);

  app.use((err, req, res, next) => {
    if (err instanceof ApiError) return fail(req, res, err.status, err.code, err.message, err.details);
    if (err.type === 'entity.parse.failed') return fail(req, res, 400, 'MALFORMED_JSON', 'Request body is not valid JSON');
    if (err.type === 'entity.too.large') return fail(req, res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    if (err.status >= 400 && err.status < 500) return fail(req, res, err.status, 'BAD_REQUEST', 'Malformed request');
    console.error(`[${req.id}]`, err);
    return fail(req, res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  });

  return app;
}

module.exports = { createApp, initData: store.reset, routes };
