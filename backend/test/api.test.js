process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX = '1000000';
process.env.OIDC_ISSUER = 'http://127.0.0.1:1/realms/kestrel';
process.env.OIDC_CLIENT_ID = 'kestrel-bank-web';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, initData, routes } = require('../src/app');
const { db } = require('../src/store');
const { createSession } = require('../src/lib/auth');

initData();
const app = createApp();
const tokenOf = (email) => createSession(db.users.find((u) => u.email === email)).accessToken;
const as = (email) => {
  const auth = `Bearer ${tokenOf(email)}`;
  return { get: (p) => request(app).get(p).set('Authorization', auth), post: (p, b) => request(app).post(p).set('Authorization', auth).send(b) };
};
const admin = as('admin@kestrelbank.test');
const manager = as('manager.downtown@kestrelbank.test');
const teller = as('teller1.downtown@kestrelbank.test');
const customer = as('samir.thompson1@example.com');
const samir = db.customers.find((c) => c.email === 'samir.thompson1@example.com');
const ownIds = () => db.accountHolders.filter((h) => h.customerId === samir.id).map((h) => h.accountId);
const spendable = () => ownIds().map((id) => db.accounts.find((a) => a.id === id)).filter((a) => a.status === 'active' && a.type !== 'fixed_deposit');

const EXPECTED = [
  'GET /api/v1/auth/sso/config', 'POST /api/v1/auth/sso/login', 'POST /api/v1/auth/logout', 'GET /api/v1/auth/me',
  'GET /api/v1/accounts', 'GET /api/v1/accounts/:id', 'GET /api/v1/transactions', 'POST /api/v1/transfers/own',
  'GET /api/v1/customers', 'GET /api/v1/customers/:id',
  'GET /ssr/dashboard', 'GET /ssr/accounts/:id/statement', 'GET /ssr/transactions/:id/receipt',
];

test('the API is exactly 10 REST endpoints and 3 server-rendered pages', () => {
  assert.deepStrictEqual(routes.map((r) => `${r.method.toUpperCase()} ${r.fullPath}`).sort(), [...EXPECTED].sort());
  assert.strictEqual(routes.filter((r) => r.kind === 'rest').length, 10);
  assert.strictEqual(routes.filter((r) => r.kind === 'ssr').length, 3);
});

test('anything else is the same plain 404, even for a super admin', async () => {
  const auth = `Bearer ${tokenOf('admin@kestrelbank.test')}`;
  const paths = ['/', '/api', '/api/v1', '/ssr', '/docs', '/health', '/unknown', '/api/v1/unknown', '/api/v1/accounts/', '/api/v1/Accounts', '/api/v1/accounts/1/unknown', '//api/v1/accounts', '/api/v1/customers/word', '/api/v1/accounts/word', '/ssr/accounts/x/statement'];
  for (const p of paths) {
    for (const m of ['get', 'post', 'put', 'patch', 'delete', 'options', 'head']) {
      const r = await request(app)[m](p).set('Authorization', auth);
      assert.strictEqual(r.status, 404, `${m} ${p}`);
      if (m !== 'head') assert.strictEqual(r.body.error.message, 'Not found');
    }
  }
});

test('other methods on the declared paths are 404 too', async () => {
  const allowed = new Set(EXPECTED);
  for (const p of new Set(EXPECTED.map((e) => e.split(' ')[1]))) {
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      if (allowed.has(`${m} ${p}`)) continue;
      const r = await request(app)[m.toLowerCase()](p.replace(':id', '1')).set('Authorization', `Bearer ${tokenOf('admin@kestrelbank.test')}`);
      assert.strictEqual(r.status, 404, `${m} ${p}`);
    }
  }
});

test('every endpoint except the two sign-in ones needs a token', async () => {
  for (const r of routes.filter((x) => x.auth)) {
    const res = await request(app)[r.method](r.fullPath.replace(':id', '1'));
    assert.strictEqual(res.status, 401, r.fullPath);
  }
});

test('sign-out ends only that session, at once', async () => {
  const a = tokenOf('samir.thompson1@example.com');
  const b = tokenOf('samir.thompson1@example.com');
  const me = (t) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`);
  assert.strictEqual((await me(a)).status, 200);
  assert.strictEqual((await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${a}`)).status, 200);
  assert.strictEqual((await me(a)).status, 401);
  assert.strictEqual((await me(b)).status, 200);
});

test('REST reads respect role and branch', async () => {
  const mine = await customer.get('/api/v1/accounts?pageSize=100');
  assert.deepStrictEqual(mine.body.data.map((a) => a.id).sort(), ownIds().sort());
  const foreign = db.accounts.find((a) => !ownIds().includes(a.id));
  assert.strictEqual((await customer.get(`/api/v1/accounts/${foreign.id}`)).status, 404);
  assert.strictEqual((await customer.get('/api/v1/customers')).status, 403);
  assert.strictEqual((await customer.get(`/api/v1/customers/${samir.id}`)).status, 200);
  for (const c of [manager, teller]) {
    const r = await c.get('/api/v1/customers?pageSize=100');
    assert.ok(r.body.data.length && r.body.data.every((x) => x.branchId === 1));
    assert.strictEqual((await c.get(`/api/v1/accounts/${db.accounts.find((a) => a.branchId === 2).id}`)).status, 404);
  }
  assert.strictEqual((await admin.get('/api/v1/customers')).body.pagination.total, db.customers.length);
  assert.strictEqual((await admin.get('/api/v1/transactions')).body.pagination.total, db.transactions.length);
});

test('a transfer moves money once and is limited to own accounts', async () => {
  const [from, to] = spendable();
  const before = [from.balanceCents, to.balanceCents];
  const body = { sourceAccountId: from.id, destinationAccountId: to.id, amount: 12.5 };
  const send = () => customer.post('/api/v1/transfers/own', body).set('Idempotency-Key', 'test-key-0001');
  assert.strictEqual((await send()).status, 201);
  assert.strictEqual((await send()).headers['idempotent-replay'], 'true');
  assert.deepStrictEqual([from.balanceCents, to.balanceCents], [before[0] - 1250, before[1] + 1250]);
  const other = db.accounts.find((a) => !ownIds().includes(a.id));
  assert.strictEqual((await customer.post('/api/v1/transfers/own', { ...body, destinationAccountId: other.id })).status, 422);
  assert.strictEqual((await customer.post('/api/v1/transfers/own', { ...body, sourceAccountId: other.id })).status, 404);
  assert.strictEqual((await customer.post('/api/v1/transfers/own', { ...body, amount: 10000.01 })).status, 422);
  assert.strictEqual((await teller.post('/api/v1/transfers/own', body)).status, 403);
});

test('server-rendered pages return HTML and escape values', async () => {
  const [a] = spendable();
  const t = db.transactions.find((x) => x.sourceAccountId === a.id);
  t.description = '<script>alert(1)</script>';
  for (const p of ['/ssr/dashboard', `/ssr/accounts/${a.id}/statement?from=2026-01-01&to=2026-12-31`, `/ssr/transactions/${t.id}/receipt`]) {
    for (const c of [customer, manager, admin]) {
      const r = await c.get(p);
      assert.strictEqual(r.status, 200, p);
      assert.match(r.headers['content-type'], /text\/html/);
      assert.ok(!r.text.includes('<script'));
    }
  }
  const foreign = db.transactions.find((x) => ![x.sourceAccountId, x.destinationAccountId].some((id) => ownIds().includes(id)));
  assert.strictEqual((await customer.get(`/ssr/transactions/${foreign.id}/receipt`)).status, 404);
});
