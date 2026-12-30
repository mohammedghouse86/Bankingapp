// Shared Zod building blocks for request validation.
const { z } = require('zod');

const id = z.coerce.number().int().positive();
const idParams = z.object({ id });

const amount = z.number({ error: 'amount must be a number' })
  .positive('amount must be greater than zero')
  .max(10000000, 'amount exceeds the maximum single transaction size')
  .refine((v) => Math.round(v * 100) === Number((v * 100).toFixed(6)), 'amount may have at most two decimal places');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const dateOrDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/, 'expected YYYY-MM-DD or ISO date-time');

const paging = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.string().max(40).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  search: z.string().trim().max(100).optional(),
};

module.exports = { z, id, idParams, amount, date, dateOrDateTime, paging };
