const { route } = require('../lib/registry');
const { db } = require('../store');
const s = require('../lib/schemas');
const { z } = s;
const ser = require('../lib/serializers');
const { paginate, includesText } = require('../lib/util');
const { branchScope, loadCustomer } = require('../lib/scope');

// REST 9
route({
  method: 'get', path: '/customers', permission: 'customers:read',
  query: z.object({
    ...s.paging,
    status: z.enum(['active', 'pending_verification', 'suspended', 'closed']).optional(),
    kycStatus: z.enum(['unverified', 'pending_review', 'verified', 'rejected']).optional(),
    branchId: s.id.optional(),
    riskRating: z.enum(['low', 'medium', 'high']).optional(),
  }).strict(),
  handler: (req, res) => {
    const q = req.v.query;
    const scope = branchScope(req.user);
    const list = db.customers.filter((c) => (scope == null || c.branchId === scope)
      && (!q.branchId || c.branchId === q.branchId) && (!q.status || c.status === q.status)
      && (!q.kycStatus || c.kycStatus === q.kycStatus) && (!q.riskRating || c.riskRating === q.riskRating)
      && includesText([c.firstName, c.lastName, `${c.firstName} ${c.lastName}`, c.email, c.customerNumber, c.phone], q.search));
    const page = paginate(list, q, { name: (c) => `${c.lastName} ${c.firstName}`, createdAt: (c) => c.createdAt, customerNumber: (c) => c.customerNumber, status: (c) => c.status }, 'name');
    res.json({ data: page.items.map((c) => ser.customer(c, req.user)), pagination: page.pagination });
  },
});

// REST 10
route({
  method: 'get', path: '/customers/:id', permission: ['customers:read', 'portal:profile'],
  params: s.idParams,
  handler: (req, res) => res.json({ data: ser.customer(loadCustomer(req.user, req.v.params.id), req.user) }),
});
