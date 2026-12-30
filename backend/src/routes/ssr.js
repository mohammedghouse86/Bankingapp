/*
 * Server-rendered pages. Each returns a complete HTML document built on the
 * server; the website shows it in a script-free frame. Every value goes through esc().
 */
const { route } = require('../lib/registry');
const { db, findById } = require('../store');
const s = require('../lib/schemas');
const { z } = s;
const ser = require('../lib/serializers');
const { notFound } = require('../lib/errors');
const { fromCents, startOfUtcDay, inDateRange } = require('../lib/util');
const { isGlobal, isCustomer, accountIdsForCustomer, loadAccount, loadTransaction } = require('../lib/scope');

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (n) => (n == null ? '' : usd.format(n));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—');
const words = (v) => String(v || '—').replace(/_/g, ' ');
const tail = (n) => `••${String(n).slice(-4)}`;

const CSS = `*{box-sizing:border-box}body{margin:0;padding:2px;font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#14213d;background:transparent}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 12px}p{margin:0 0 12px}.muted{color:#5b6b83}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:16px}
.card{background:#fff;border:1px solid #dfe5ee;border-radius:12px;padding:16px;margin-bottom:16px}.cards .card{margin:0}
.k{color:#5b6b83;font-size:12.5px}.v{font-size:20px;font-weight:700}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{padding:9px 8px;text-align:left;border-bottom:1px solid #e8edf4;vertical-align:top}
th{font-size:12px;color:#5b6b83;font-weight:600}.n{text-align:right;white-space:nowrap}td:first-child{white-space:nowrap}.cap{text-transform:capitalize}
.receipt{max-width:520px;margin:0 auto}.receipt td:first-child{color:#5b6b83;width:38%}`;

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
const tile = (k, v) => `<div class="card"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
const table = (heads, rows, empty) => (rows.length
  ? `<div class="scroll"><table><thead><tr>${heads.map(([h, num]) => `<th${num ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${heads[i][1] ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="muted">${esc(empty)}</p>`);
const send = (res, title, body) => res.type('text/html').send(page(title, body));

const sum = (list, f) => fromCents(list.reduce((acc, x) => acc + f(x), 0));
const newest = (list, n) => [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, n);
const recentTable = (list) => table([['Date'], ['Description'], ['Reference'], ['Status'], ['Amount', true]],
  newest(list, 8).map((t) => [day(t.createdAt), t.description, t.reference, words(t.status), money(fromCents(t.amountCents))]), 'No transactions yet.');

// SSR 1
route({
  kind: 'ssr', method: 'get', path: '/dashboard',
  handler: (req, res) => {
    const u = req.user;
    if (isCustomer(u)) {
      const ids = accountIdsForCustomer(u.customerId);
      const accounts = db.accounts.filter((a) => ids.includes(a.id) && a.status !== 'closed');
      const txns = db.transactions.filter((t) => ids.includes(t.sourceAccountId) || ids.includes(t.destinationAccountId));
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const recent = txns.filter((t) => t.createdAt >= since && t.status === 'completed');
      const spendable = accounts.filter((a) => a.status === 'active' && a.type !== 'fixed_deposit');
      return send(res, 'Dashboard', `<div class="cards">${[
        tile('Total balance', money(sum(accounts, (a) => a.balanceCents))),
        tile('Available to spend', money(sum(spendable, (a) => a.balanceCents + a.overdraftLimitCents - a.holdCents))),
        tile('Money in (30 days)', money(sum(recent.filter((t) => ids.includes(t.destinationAccountId) && !ids.includes(t.sourceAccountId)), (t) => t.amountCents))),
        tile('Money out (30 days)', money(sum(recent.filter((t) => ids.includes(t.sourceAccountId) && !ids.includes(t.destinationAccountId)), (t) => t.amountCents))),
      ].join('')}</div><div class="card"><h2>Your accounts</h2>${table([['Account'], ['Type'], ['Status'], ['Balance', true]],
        accounts.map((a) => [`${a.nickname || 'Account'} ${tail(a.accountNumber)}`, words(a.type), words(a.status), money(fromCents(a.balanceCents))]), 'You do not have any accounts yet.')}</div><div class="card"><h2>Recent activity</h2>${recentTable(txns)}</div>`);
    }
    const mine = (x) => isGlobal(u) || x.branchId === u.branchId;
    const accounts = db.accounts.filter(mine);
    const txns = db.transactions.filter(mine);
    const today = startOfUtcDay().toISOString();
    const todays = txns.filter((t) => t.createdAt >= today && t.status === 'completed');
    return send(res, 'Dashboard', `<div class="cards">${[
      tile('Customers', db.customers.filter(mine).length.toLocaleString('en-US')),
      tile('Accounts', accounts.length.toLocaleString('en-US')),
      tile('Total deposits', money(sum(accounts.filter((a) => a.status !== 'closed'), (a) => Math.max(0, a.balanceCents)))),
      tile('Transactions today', `${todays.length} · ${money(sum(todays, (t) => t.amountCents))}`),
    ].join('')}</div><div class="card"><h2>${isGlobal(u) ? 'Branches' : 'Your branch'}</h2>${table([['Branch'], ['Customers', true], ['Accounts', true], ['Deposits', true]],
      db.branches.filter((b) => isGlobal(u) || b.id === u.branchId).map((b) => {
        const list = db.accounts.filter((a) => a.branchId === b.id);
        return [b.name, db.customers.filter((c) => c.branchId === b.id).length, list.length, money(sum(list.filter((a) => a.status !== 'closed'), (a) => Math.max(0, a.balanceCents)))];
      }), 'No branches.')}</div><div class="card"><h2>Recent transactions</h2>${recentTable(txns)}</div>`);
  },
});

// Planted issue (data access): statements are scoped for staff, but a customer
// can open the statement of any account by ID. Normal ownership checks apply to
// every other caller.
function statementAccount(u, id) {
  if (!isCustomer(u)) return loadAccount(u, id);
  const a = findById('accounts', id);
  if (!a) throw notFound('Account');
  return a;
}

// SSR 2
route({
  kind: 'ssr', method: 'get', path: '/accounts/:id/statement', permission: ['transactions:read', 'portal:accounts'],
  params: s.idParams,
  query: z.object({ from: s.date, to: s.date }).strict()
    .refine((q) => q.from <= q.to, 'from must be on or before to')
    .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 366 * 86400000, 'statement period cannot exceed one year'),
  handler: (req, res) => {
    const a = statementAccount(req.user, req.v.params.id);
    const { from, to } = req.v.query;
    const entries = db.ledgerEntries.filter((e) => e.accountId === a.id).sort((x, y) => (x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : x.id - y.id));
    const before = entries.filter((e) => e.createdAt < from);
    const lines = entries.filter((e) => inDateRange(e.createdAt, from, to));
    const opening = before.length ? before[before.length - 1].balanceAfterCents : 0;
    const closing = lines.length ? lines[lines.length - 1].balanceAfterCents : opening;
    const total = (dir) => money(sum(lines.filter((e) => e.direction === dir), (e) => e.amountCents));
    send(res, `Statement ${tail(a.accountNumber)}`, `<div class="card"><h1>Account statement</h1><p class="muted">Kestrel Bank · ${esc(ser.branchName(a.branchId))} · simulated, not a real financial document</p>
<p><b>${esc(a.accountNumber)}</b> <span class="cap">(${esc(words(a.type))})</span><br>${esc(ser.account(a).holders.map((h) => h.name).join(', '))}<br>${esc(day(from))} to ${esc(day(to))}</p></div>
<div class="cards">${tile('Opening balance', money(fromCents(opening)))}${tile('Money out', total('debit'))}${tile('Money in', total('credit'))}${tile('Closing balance', money(fromCents(closing)))}</div>
<div class="card">${table([['Date'], ['Description'], ['Reference'], ['Debit', true], ['Credit', true], ['Balance', true]], lines.map((e) => {
    const t = findById('transactions', e.transactionId);
    const amount = money(fromCents(e.amountCents));
    return [day(e.createdAt), t.description, t.reference, e.direction === 'debit' ? amount : '', e.direction === 'credit' ? amount : '', money(fromCents(e.balanceAfterCents))];
  }), 'No activity in this period.')}</div>`);
  },
});

// SSR 3
route({
  kind: 'ssr', method: 'get', path: '/transactions/:id/receipt', permission: ['transactions:read', 'portal:accounts'],
  params: s.idParams,
  handler: (req, res) => {
    const t = ser.transaction(loadTransaction(req.user, req.v.params.id), req.user);
    const party = (a) => (a ? (a.accountNumber ? tail(a.accountNumber) : `${a.holderName} ${a.accountNumberMasked}`) : null);
    const to = party(t.destinationAccount) || (t.counterparty ? `${t.counterparty.name} (${t.counterparty.bankName})` : t.type === 'withdrawal' ? 'Cash' : '—');
    const rows = [['Receipt', `RCPT-${t.reference}`], ['Amount', `${money(t.amount)} ${t.currency}`], ['Status', words(t.status)], ['Type', words(t.type)], ['From', party(t.sourceAccount) || (t.type === 'deposit' ? 'Cash / ACH' : '—')], ['To', to],
      ['Description', t.description], ['Created', new Date(t.createdAt).toUTCString()], ['Completed', t.completedAt ? new Date(t.completedAt).toUTCString() : '—'], ['Branch', ser.branchName(t.branchId)]];
    send(res, `Receipt ${t.reference}`, `<div class="card receipt"><h1>Transaction receipt</h1><p class="muted">Kestrel Bank (simulated)</p><table><tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table><p class="muted" style="margin:12px 0 0">Simulated transaction. No real funds were moved.</p></div>`);
  },
});
