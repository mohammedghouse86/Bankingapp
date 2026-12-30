/*
 * Money-movement engine. Balances change only here, through postings that write
 * ledger entries. Everything runs synchronously, so a check and its balance
 * update can never interleave with another request.
 */
const { db, nextId, findById } = require('../store');
const { conflict, unprocessable } = require('../lib/errors');
const { nowIso, reference, fromCents, startOfUtcDay } = require('../lib/util');
const { audit } = require('../lib/audit');

const available = (a) => a.balanceCents + a.overdraftLimitCents - a.holdCents;

function assertCanDebit(acc) {
  if (acc.type === 'fixed_deposit') throw unprocessable('ACCOUNT_RESTRICTED', 'Fixed deposit accounts cannot be debited directly');
  if (acc.status !== 'active') throw unprocessable('ACCOUNT_NOT_ACTIVE', `Account ${acc.accountNumber} is ${acc.status} and cannot be debited`);
}

function assertCanCredit(acc) {
  if (acc.type === 'fixed_deposit') throw unprocessable('ACCOUNT_RESTRICTED', 'Fixed deposit accounts cannot receive ad-hoc credits');
  if (acc.status === 'closed' || acc.status === 'frozen') throw unprocessable('ACCOUNT_NOT_ACTIVE', `Account ${acc.accountNumber} is ${acc.status} and cannot receive funds`);
}

function assertFunds(acc, amountCents) {
  if (available(acc) < amountCents) {
    throw unprocessable('INSUFFICIENT_FUNDS', 'Insufficient available balance', { available: fromCents(available(acc)), requested: fromCents(amountCents) });
  }
}

/** Sum of today's debits from an account matching `filter` (pending + completed). */
function debitedToday(accountId, filter = () => true) {
  const since = startOfUtcDay().toISOString();
  return db.transactions
    .filter((t) => t.sourceAccountId === accountId && t.createdAt >= since && (t.status === 'completed' || t.status === 'pending_approval') && filter(t))
    .reduce((sum, t) => sum + t.amountCents, 0);
}

function ledgerEntry(t, acc, direction) {
  db.ledgerEntries.push({ id: nextId('ledgerEntries'), transactionId: t.id, accountId: acc.id, direction, amountCents: t.amountCents, balanceAfterCents: acc.balanceCents, createdAt: t.completedAt });
}

function applyPosting(t) {
  const now = nowIso();
  t.status = 'completed';
  t.completedAt = now;
  const src = t.sourceAccountId ? findById('accounts', t.sourceAccountId) : null;
  const dst = t.destinationAccountId ? findById('accounts', t.destinationAccountId) : null;
  if (src) {
    src.balanceCents -= t.amountCents;
    src.lastActivityAt = now;
    src.updatedAt = now;
    t.sourceBalanceAfterCents = src.balanceCents;
    ledgerEntry(t, src, 'debit');
  }
  if (dst) {
    dst.balanceCents += t.amountCents;
    dst.lastActivityAt = now;
    dst.updatedAt = now;
    t.destinationBalanceAfterCents = dst.balanceCents;
    ledgerEntry(t, dst, 'credit');
  }
}

/**
 * Idempotency: a retry with the same key from the same user returns the
 * original transaction; reusing a key for a different request is rejected.
 */
function findIdempotent(actor, key, fingerprint) {
  if (!key) return null;
  const existing = db.transactions.find((t) => t.idempotencyKey === key && t.initiatedBy === actor.id);
  if (!existing) return null;
  if (existing.idempotencyFingerprint !== fingerprint) {
    throw conflict('Idempotency-Key was already used for a different request');
  }
  return existing;
}

/** Posts a transfer. opts: { source, destination, amountCents, description, customerId, idempotencyKey, fingerprint } */
function transfer(req, { source, destination, amountCents, description, customerId, idempotencyKey, fingerprint }) {
  assertCanDebit(source);
  assertCanCredit(destination);
  assertFunds(source, amountCents);
  const t = {
    id: nextId('transactions'), reference: reference('TRF'), type: 'transfer', channel: 'online', status: 'completed',
    amountCents, currency: 'USD', sourceAccountId: source.id, destinationAccountId: destination.id, beneficiaryId: null, counterparty: null,
    description, customerId, branchId: source.branchId, initiatedBy: req.user.id, initiatedByRole: req.user.role,
    approvedBy: null, approvedAt: null, rejectedBy: null, rejectionReason: null, reversalOfId: null, reversedById: null,
    idempotencyKey, idempotencyFingerprint: fingerprint, sourceBalanceAfterCents: null, destinationBalanceAfterCents: null,
    createdAt: nowIso(), completedAt: null,
  };
  db.transactions.push(t);
  applyPosting(t);
  audit(req, { action: 'transaction.transfer', entityType: 'transaction', entityId: t.id, details: { reference: t.reference, amount: fromCents(amountCents) } });
  return t;
}

module.exports = { debitedToday, findIdempotent, transfer };
