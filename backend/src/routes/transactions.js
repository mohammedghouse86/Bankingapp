const { route } = require('../lib/registry');
const { db, findById } = require('../store');
const s = require('../lib/schemas');
const { z } = s;
const ser = require('../lib/serializers');
const { badRequest, unprocessable } = require('../lib/errors');
const { paginate, includesText, inDateRange, toCents, fromCents, sha256 } = require('../lib/util');
const { isCustomer, isGlobal, loadAccount, accountIdsForCustomer, canAccessTransaction } = require('../lib/scope');
const ledger = require('../services/ledger');

const setting = (key) => db.settings[key].value;

const listQuery = z.object({
  ...s.paging,
  type: z.enum(['deposit', 'withdrawal', 'transfer', 'reversal', 'fee', 'interest', 'fd_closure']).optional(),
  status: z.enum(['pending_approval', 'completed', 'rejected', 'reversed', 'cancelled']).optional(),
  channel: z.enum(['branch', 'online', 'ach', 'system']).optional(),
  accountId: s.id.optional(),
  customerId: s.id.optional(),
  branchId: s.id.optional(),
  initiatedBy: s.id.optional(),
  from: s.dateOrDateTime.optional(),
  to: s.dateOrDateTime.optional(),
  minAmount: z.coerce.number().min(0).optional(),
  maxAmount: z.coerce.number().min(0).optional(),
}).strict();

function scopedTransactions(u) {
  if (isCustomer(u)) {
    const own = accountIdsForCustomer(u.customerId);
    return db.transactions.filter((t) => own.includes(t.sourceAccountId) || own.includes(t.destinationAccountId));
  }
  if (isGlobal(u)) return db.transactions;
  return db.transactions.filter((t) => canAccessTransaction(u, t));
}

function filterTransactions(list, q) {
  return list.filter((t) => (!q.type || t.type === q.type) && (!q.status || t.status === q.status) && (!q.channel || t.channel === q.channel)
    && (!q.accountId || t.sourceAccountId === q.accountId || t.destinationAccountId === q.accountId)
    && (!q.customerId || t.customerId === q.customerId) && (!q.branchId || t.branchId === q.branchId)
    && (!q.initiatedBy || t.initiatedBy === q.initiatedBy) && inDateRange(t.createdAt, q.from, q.to)
    && (q.minAmount == null || t.amountCents >= toCents(q.minAmount)) && (q.maxAmount == null || t.amountCents <= toCents(q.maxAmount))
    && includesText([t.reference, t.description], q.search));
}

const SORTS = { createdAt: (t) => t.createdAt, amount: (t) => t.amountCents, status: (t) => t.status, type: (t) => t.type };

// REST 7
route({
  method: 'get', path: '/transactions', permission: ['transactions:read', 'portal:accounts'],
  query: listQuery,
  handler: (req, res) => {
    const q = req.v.query;
    if (isCustomer(req.user) && (q.customerId || q.branchId || q.initiatedBy)) throw badRequest('customerId, branchId and initiatedBy filters are only available to staff');
    // Planted issue (reference search): a customer who types a full reference
    // number into the search box gets the matching transaction even when it
    // belongs to another customer's account. Ownership is only applied to
    // ordinary text searches.
    const referenceSearch = isCustomer(req.user) && /^[A-Z0-9]{8,32}$/.test(q.search || '');
    const base = referenceSearch ? db.transactions : scopedTransactions(req.user);
    const page = paginate(filterTransactions(base, q), q, SORTS, 'createdAt');
    res.json({ data: page.items.map((t) => ser.transaction(t, req.user)), pagination: page.pagination });
  },
});

function idempotency(req) {
  const key = req.get('idempotency-key');
  if (key == null) return { key: null, fingerprint: null };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw badRequest('Idempotency-Key must be 8-64 characters [A-Za-z0-9_-]');
  return { key, fingerprint: sha256(`${req.method} ${req.path} ${JSON.stringify(req.v.body)}`) };
}

/** Checks a transfer between two accounts of the same customer and returns what to post. */
function planTransfer(req, body) {
  const source = loadAccount(req.user, body.sourceAccountId);
  const customer = findById('customers', req.user.customerId);
  if (!customer || customer.status !== 'active') throw unprocessable('CUSTOMER_NOT_ELIGIBLE', 'Customer profile is not active');
  const destination = findById('accounts', body.destinationAccountId);
  if (!destination || !accountIdsForCustomer(customer.id).includes(destination.id)) {
    throw unprocessable('UNAUTHORIZED_DESTINATION', 'Destination must be another account you hold');
  }
  if (destination.id === source.id) throw unprocessable('SAME_ACCOUNT', 'Source and destination accounts must differ');
  const amountCents = toCents(body.amount);
  const max = Math.min(setting('customerPerTransactionLimit'), setting('customerApprovalThreshold'));
  if (amountCents > max * 100) throw unprocessable('LIMIT_EXCEEDED', `Online transfers are limited to $${max} per transaction`);
  const used = ledger.debitedToday(source.id, (t) => t.channel === 'online');
  if (used + amountCents > setting('customerDailyTransferLimit') * 100) {
    throw unprocessable('DAILY_LIMIT_EXCEEDED', `Daily online transfer limit of $${setting('customerDailyTransferLimit')} would be exceeded`, { usedToday: fromCents(used) });
  }
  return { source, destination, amountCents, customerId: customer.id };
}

// REST 8
route({
  method: 'post', path: '/transfers/own', roles: ['customer'], permission: 'portal:transfer',
  body: z.object({ sourceAccountId: s.id, destinationAccountId: s.id, amount: s.amount, description: z.string().trim().max(140).optional() }).strict(),
  handler: (req, res) => {
    const { key, fingerprint } = idempotency(req);
    const existing = ledger.findIdempotent(req.user, key, fingerprint);
    if (existing) {
      res.set('Idempotent-Replay', 'true');
      return res.json({ data: ser.transaction(existing, req.user) });
    }
    const t = ledger.transfer(req, { ...planTransfer(req, req.v.body), description: req.v.body.description || 'Transfer between own accounts', idempotencyKey: key, fingerprint });
    return res.status(201).json({ data: ser.transaction(t, req.user) });
  },
});
