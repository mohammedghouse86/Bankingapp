const { route } = require('../lib/registry');
const { db, findById } = require('../store');
const s = require('../lib/schemas');
const { z } = s;
const ser = require('../lib/serializers');
const { paginate, includesText, toCents } = require('../lib/util');
const { branchScope, isCustomer, loadAccount, accountIdsForCustomer, holderCustomerIds } = require('../lib/scope');

const READ = ['accounts:read', 'portal:accounts'];
const fullName = (c) => `${c.firstName} ${c.lastName}`;

// REST 5
route({
  method: 'get', path: '/accounts', permission: READ,
  query: z.object({
    ...s.paging,
    type: z.enum(['savings', 'checking', 'fixed_deposit']).optional(),
    status: z.enum(['active', 'frozen', 'dormant', 'closed']).optional(),
    branchId: s.id.optional(),
    customerId: s.id.optional(),
    minBalance: z.coerce.number().optional(),
  }).strict(),
  handler: (req, res) => {
    const q = req.v.query;
    const u = req.user;
    let list;
    if (isCustomer(u)) {
      const own = accountIdsForCustomer(u.customerId);
      list = db.accounts.filter((a) => own.includes(a.id));
    } else {
      const scope = branchScope(u);
      list = db.accounts.filter((a) => scope == null || a.branchId === scope);
      if (q.branchId) list = list.filter((a) => a.branchId === q.branchId);
      if (q.customerId) { const ids = accountIdsForCustomer(q.customerId); list = list.filter((a) => ids.includes(a.id)); }
    }
    list = list.filter((a) => (!q.type || a.type === q.type) && (!q.status || a.status === q.status)
      && (q.minBalance == null || a.balanceCents >= toCents(q.minBalance))
      && includesText([a.accountNumber, a.nickname, ...holderCustomerIds(a.id).map((cid) => { const c = findById('customers', cid); return c && fullName(c); })], q.search));
    const page = paginate(list, q, { accountNumber: (a) => a.accountNumber, balance: (a) => a.balanceCents, openedAt: (a) => a.openedAt, lastActivityAt: (a) => a.lastActivityAt, status: (a) => a.status }, 'openedAt');
    res.json({ data: page.items.map(ser.account), pagination: page.pagination });
  },
});

// REST 6
route({
  method: 'get', path: '/accounts/:id', permission: READ,
  params: s.idParams,
  handler: (req, res) => res.json({ data: ser.account(loadAccount(req.user, req.v.params.id)) }),
});
