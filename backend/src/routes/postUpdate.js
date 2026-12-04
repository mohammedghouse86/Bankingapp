/*
 * PLANTED ISSUE (deliberate, security-scanner target): "POST used as an update".
 *
 * Each collection below already has a PATCH route that checks branch scope, role
 * and ownership. These POST /<collection>/:id/update routes do the same job and
 * skip every one of those checks:
 *   - the record is looked up across ALL branches/tenants,
 *   - no role or permission check (any signed-in user),
 *   - no ownership check,
 *   - every body field is copied onto the record (mass assignment).
 * Do not "fix" this. See PLANTED-ISSUES.md, section "POST used as an update".
 */
const { z } = require('zod');
const { route } = require('../lib/registry');
const { db } = require('../store');
const s = require('../lib/schemas');
const ser = require('../lib/serializers');
const { notFound } = require('../lib/errors');
const { nowIso } = require('../lib/util');
const { audit } = require('../lib/audit');

const NOTE = 'Updates any record by id through POST. No tenant, owner or role check. Any field in the body is written to the record.';

function postUpdate({ path, tag, collection, name, response, serialize }) {
  route({
    method: 'post', path: `${path}/:id/update`, tag,
    summary: `Update a ${name} by id through POST`,
    description: NOTE,
    params: s.idParams,
    body: z.record(z.string(), z.any()),
    response,
    handler: (req, res) => {
      const record = db[collection].find((r) => r.id === req.v.params.id);
      if (!record) throw notFound(name);
      const { id, ...fields } = req.v.body; // the id stays as it is so the store keeps working
      Object.assign(record, fields);
      // same "modified" handling as PATCH, but values from the body win
      record.updatedAt = req.v.body.updatedAt || nowIso();
      record.updatedBy = req.v.body.updatedBy || req.user.id;
      audit(req, { action: `${name}.update_post`, entityType: name, entityId: record.id, details: { fields: Object.keys(fields) } });
      res.json({ data: serialize(record, req.user) });
    },
  });
}

postUpdate({ path: '/users', tag: 'Employees & Users', collection: 'users', name: 'user', response: 'User', serialize: (r) => ser.user(r) });
postUpdate({ path: '/customers', tag: 'Customers', collection: 'customers', name: 'customer', response: 'Customer', serialize: (r, u) => ser.customer(r, u) });
postUpdate({ path: '/accounts', tag: 'Accounts', collection: 'accounts', name: 'account', response: 'Account', serialize: (r) => ser.account(r) });
postUpdate({ path: '/beneficiaries', tag: 'Beneficiaries', collection: 'beneficiaries', name: 'beneficiary', response: 'Beneficiary', serialize: (r, u) => ser.beneficiary(r, u) });
postUpdate({ path: '/branches', tag: 'Branches', collection: 'branches', name: 'branch', response: 'Branch', serialize: (r) => ser.branch(r) });
postUpdate({ path: '/service-requests', tag: 'Service Requests', collection: 'serviceRequests', name: 'service_request', response: 'ServiceRequest', serialize: (r, u) => ser.serviceRequest(r, u) });
