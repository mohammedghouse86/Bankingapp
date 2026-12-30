/*
 * Route registry. Every endpoint is declared once with its method, path, access
 * rule and Zod schemas. The same list drives the allowlist in app.js, so a
 * request that does not match a declared endpoint never reaches a handler.
 */
const express = require('express');
const { authenticate, requirePermission } = require('./auth');
const { badRequest, forbidden } = require('./errors');
const { audit } = require('./audit');

const REST = '/api/v1';
const SSR = '/ssr';
const routes = [];
const router = express.Router({ caseSensitive: true, strict: true });

function formatIssues(error) {
  return error.issues.map((i) => ({
    field: i.path.join('.') || null,
    message: i.code === 'unrecognized_keys' ? `Unrecognized field(s): ${i.keys.join(', ')}` : i.message,
  }));
}

function validate(spec) {
  return (req, res, next) => {
    req.v = { params: {}, query: {}, body: {} };
    for (const part of ['params', 'query', 'body']) {
      if (!spec[part]) continue;
      const result = spec[part].safeParse(req[part] === undefined ? {} : req[part]);
      if (!result.success) {
        throw badRequest(part === 'body' ? 'Request body validation failed' : `Invalid ${part === 'params' ? 'path parameter' : 'query parameter'}`, formatIssues(result.error));
      }
      req.v[part] = result.data;
    }
    next();
  };
}

function requireRole(roles) {
  return (req, res, next) => {
    if (roles.includes(req.user.role)) return next();
    audit(req, { action: 'authz.denied', outcome: 'denied' });
    throw forbidden();
  };
}

/** spec: { method, path, kind?: 'rest'|'ssr', auth? (default true), permission?, roles?, params?, query?, body?, handler } */
function route(spec) {
  const s = { auth: true, kind: 'rest', ...spec };
  s.fullPath = (s.kind === 'ssr' ? SSR : REST) + s.path;
  s.pattern = new RegExp(`^${s.fullPath.replace(/:id/g, '\\d+')}$`);
  routes.push(s);
  const chain = [];
  if (s.auth) chain.push(authenticate);
  if (s.roles) chain.push(requireRole(s.roles));
  if (s.permission) chain.push(requirePermission(s.permission));
  chain.push(validate(s), s.handler);
  router[s.method](s.fullPath, ...chain);
}

/** True when the method and path belong to a declared endpoint (a CORS preflight is judged by the method it asks for). */
function isDeclared(req) {
  const method = req.method === 'OPTIONS' ? req.get('access-control-request-method') : req.method;
  return Boolean(method) && routes.some((s) => s.method.toUpperCase() === method && s.pattern.test(req.path));
}

module.exports = { router, route, routes, isDeclared };
