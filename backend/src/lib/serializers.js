/*
 * Response serializers. Records are never returned raw: each serializer
 * whitelists fields, masks sensitive values and adapts to the viewer's role.
 */
const { db, findById } = require('../store');
const { fromCents, maskTail, maskName } = require('./util');
const { isCustomer, accountIdsForCustomer } = require('./scope');

const fullName = (p) => (p ? `${p.firstName} ${p.lastName}`.trim() : null);
const branchName = (id) => { const b = id && findById('branches', id); return b ? b.name : null; };
const userRef = (id) => { const u = id && findById('users', id); return u ? { id: u.id, name: fullName(u), role: u.role } : null; };

function user(u) {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    firstName: u.firstName,
    lastName: u.lastName,
    phone: u.phone,
    branchId: u.branchId,
    branchName: branchName(u.branchId),
    customerId: u.customerId,
    status: u.status,
    employeeCode: u.employeeCode,
    title: u.title,
    hireDate: u.hireDate,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function customer(c, viewer) {
  const self = isCustomer(viewer);
  const out = {
    id: c.id,
    customerNumber: c.customerNumber,
    firstName: c.firstName,
    lastName: c.lastName,
    fullName: fullName(c),
    email: c.email,
    phone: c.phone,
    dateOfBirth: c.dateOfBirth,
    nationalIdMasked: maskTail(c.nationalId.replace(/\D/g, ''), 4),
    address: c.address,
    occupation: c.occupation,
    branchId: c.branchId,
    branchName: branchName(c.branchId),
    status: c.status,
    kycStatus: c.kycStatus,
    kyc: c.kyc ? {
      documentType: c.kyc.documentType,
      documentNumberMasked: maskTail(c.kyc.documentNumber, 3),
      submittedAt: c.kyc.submittedAt,
      verifiedAt: c.kyc.verifiedAt,
      ...(self ? {} : { score: c.kyc.score, decisionNote: c.kyc.decisionNote || null, verifiedBy: userRef(c.kyc.verifiedBy) }),
    } : null,
    portalAccess: Boolean(c.userId && (findById('users', c.userId) || {}).status === 'active'),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
  if (!self) {
    out.annualIncome = c.annualIncome;
    out.riskRating = c.riskRating;
    out.createdBy = userRef(c.createdBy);
    out.accountCount = accountIdsForCustomer(c.id).length;
  }
  return out;
}

function holdersOf(accountId) {
  return db.accountHolders.filter((h) => h.accountId === accountId).map((h) => {
    const c = findById('customers', h.customerId);
    return { customerId: h.customerId, name: fullName(c), customerNumber: c ? c.customerNumber : null, holderType: h.holderType, addedAt: h.addedAt };
  });
}

function account(a) {
  const br = findById('branches', a.branchId);
  return {
    id: a.id,
    accountNumber: a.accountNumber,
    routingNumber: br ? br.routingNumber : null,
    branchId: a.branchId,
    branchName: br ? br.name : null,
    type: a.type,
    currency: a.currency,
    status: a.status,
    statusReason: a.statusReason,
    ledgerBalance: fromCents(a.balanceCents),
    availableBalance: a.status === 'closed' ? 0 : fromCents(a.balanceCents + a.overdraftLimitCents - a.holdCents),
    holdAmount: fromCents(a.holdCents),
    overdraftLimit: fromCents(a.overdraftLimitCents),
    interestRate: a.interestRate,
    nickname: a.nickname,
    fixedDeposit: a.fixedDeposit ? {
      principal: fromCents(a.fixedDeposit.principalCents),
      termMonths: a.fixedDeposit.termMonths,
      maturityDate: a.fixedDeposit.maturityDate,
      linkedAccountId: a.fixedDeposit.linkedAccountId,
    } : null,
    holders: holdersOf(a.id),
    openedAt: a.openedAt,
    closedAt: a.closedAt,
    lastActivityAt: a.lastActivityAt,
  };
}

function accountRef(id, viewer, ownIds) {
  const a = id && findById('accounts', id);
  if (!a) return null;
  if (isCustomer(viewer) && !ownIds.includes(a.id)) {
    // Counterparty account belonging to someone else: masked.
    const holder = findById('customers', db.accountHolders.find((h) => h.accountId === a.id).customerId);
    return { accountNumberMasked: maskTail(a.accountNumber, 4), holderName: maskName(holder.firstName, holder.lastName) };
  }
  return { id: a.id, accountNumber: a.accountNumber, type: a.type, nickname: a.nickname };
}

function transaction(t, viewer) {
  const self = isCustomer(viewer);
  const ownIds = self ? accountIdsForCustomer(viewer.customerId) : [];
  const ben = t.beneficiaryId ? findById('beneficiaries', t.beneficiaryId) : null;
  const showBen = ben && (!self || ben.customerId === viewer.customerId);
  const out = {
    id: t.id,
    reference: t.reference,
    type: t.type,
    channel: t.channel,
    status: t.status,
    amount: fromCents(t.amountCents),
    currency: t.currency,
    description: t.description,
    sourceAccount: accountRef(t.sourceAccountId, viewer, ownIds),
    destinationAccount: accountRef(t.destinationAccountId, viewer, ownIds),
    beneficiary: showBen ? { id: ben.id, name: ben.name, nickname: ben.nickname, bankName: ben.bankName, accountNumberMasked: maskTail(ben.accountNumber, 4) } : null,
    counterparty: t.counterparty && (!self || ownIds.includes(t.sourceAccountId)) ? { name: t.counterparty.name, bankName: t.counterparty.bankName, accountNumberMasked: maskTail(t.counterparty.accountNumber, 4) } : null,
    branchId: t.branchId,
    initiatedByRole: t.initiatedByRole,
    rejectionReason: t.rejectionReason,
    reversalOfId: t.reversalOfId,
    reversedById: t.reversedById,
    createdAt: t.createdAt,
    completedAt: t.completedAt,
  };
  if (!self) {
    out.branchName = branchName(t.branchId);
    out.customerId = t.customerId;
    out.initiatedBy = userRef(t.initiatedBy);
    out.approvedBy = userRef(t.approvedBy);
    out.approvedAt = t.approvedAt;
    out.rejectedBy = userRef(t.rejectedBy);
    out.sourceBalanceAfter = t.sourceBalanceAfterCents == null ? null : fromCents(t.sourceBalanceAfterCents);
    out.destinationBalanceAfter = t.destinationBalanceAfterCents == null ? null : fromCents(t.destinationBalanceAfterCents);
  } else {
    out.sourceBalanceAfter = ownIds.includes(t.sourceAccountId) && t.sourceBalanceAfterCents != null ? fromCents(t.sourceBalanceAfterCents) : null;
    out.destinationBalanceAfter = ownIds.includes(t.destinationAccountId) && t.destinationBalanceAfterCents != null ? fromCents(t.destinationBalanceAfterCents) : null;
  }
  return out;
}

module.exports = { user, customer, account, transaction, branchName };
