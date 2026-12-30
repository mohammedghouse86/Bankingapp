import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Card, DataTable, Field, PageHeader, ServerPage, StatusBadge, Tabs, daysAgo, fmtDate, label, money, today, useApi, useDebounced } from '../ui';
import { acctName, seenFrom, txnColumns } from './common';

export function AccountsList() {
  const { isCustomer } = useAuth();
  return isCustomer ? <MyAccounts /> : <StaffAccounts />;
}

function MyAccounts() {
  const q = useApi(api.accounts, { pageSize: 100, sort: 'openedAt', order: 'asc' });
  return (
    <>
      <PageHeader title="My accounts" subtitle="Balances, activity and statements." />
      <Async q={q}>{(list) => (list.length ? (
        <div className="grid grid-3">
          {list.map((a) => (
            <Link key={a.id} to={`/accounts/${a.id}`} className="acct-card">
              <div className="row between"><span className="type">{label(a.type)}</span><StatusBadge status={a.status} /></div>
              <div className="bal">{money(a.ledgerBalance)}</div>
              <div className="subtle">{a.nickname || 'Account'} ••{a.accountNumber.slice(-4)}</div>
              <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>Available {money(a.availableBalance)}</div>
            </Link>
          ))}
        </div>
      ) : <Card><p className="muted" style={{ margin: 0 }}>You do not have any accounts yet.</p></Card>)}</Async>
    </>
  );
}

export const accountColumns = [
  { key: 'accountNumber', label: 'Account', sort: 'accountNumber', render: (a) => <div><span className="mono">{a.accountNumber}</span>{a.nickname && <div className="subtle">{a.nickname}</div>}</div> },
  { key: 'holders', label: 'Holder(s)', render: (a) => a.holders.map((h) => h.name).join(', ') },
  { key: 'type', label: 'Type', render: (a) => <span style={{ textTransform: 'capitalize' }}>{label(a.type)}</span> },
  { key: 'branchName', label: 'Branch' },
  { key: 'status', label: 'Status', sort: 'status', render: (a) => <StatusBadge status={a.status} /> },
  { key: 'balance', label: 'Balance', num: true, sort: 'balance', render: (a) => money(a.ledgerBalance) },
];

function StaffAccounts() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const s = useDebounced(search);
  return (
    <>
      <PageHeader title="Accounts" subtitle="Search customer accounts." />
      <Card flush title={(
        <div className="filters">
          <div className="input-prefix search"><span><Search size={14} /></span><input className="input" placeholder="Account number, nickname or holder" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search accounts" /></div>
          <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">All types</option>{['checking', 'savings', 'fixed_deposit'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['active', 'frozen', 'dormant', 'closed'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
        </div>
      )}>
        <DataTable load={api.accounts} params={{ search: s, type, status }} initialSort={{ key: 'openedAt', order: 'desc' }} onRowClick={(a) => navigate(`/accounts/${a.id}`)} columns={accountColumns} />
      </Card>
    </>
  );
}

export function AccountDetail() {
  const { id } = useParams();
  const q = useApi(api.account, id);
  const [tab, setTab] = useState('activity');
  return (
    <Async q={q}>{(a) => (
      <>
        <PageHeader title={acctName(a)} subtitle={`${a.accountNumber} · ${a.branchName}`} crumbs={[{ label: 'Accounts', to: '/accounts' }, { label: acctName(a) }]} actions={<StatusBadge status={a.status} />} />
        <div className="stack">
          <Card>
            <dl className="dl">
              <dt>Balance</dt><dd><b>{money(a.ledgerBalance)}</b></dd>
              <dt>Available</dt><dd>{money(a.availableBalance)}</dd>
              <dt>Type</dt><dd style={{ textTransform: 'capitalize' }}>{label(a.type)}</dd>
              <dt>Holder(s)</dt><dd>{a.holders.map((h) => h.name).join(', ')}</dd>
              <dt>Interest rate</dt><dd>{a.interestRate}%</dd>
              <dt>Opened</dt><dd>{fmtDate(a.openedAt)}</dd>
            </dl>
          </Card>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'activity', label: 'Activity' }, { value: 'statement', label: 'Statement' }]} />
          {tab === 'activity' ? <Activity id={a.id} /> : <Statement id={a.id} />}
        </div>
      </>
    )}</Async>
  );
}

function Activity({ id }) {
  const navigate = useNavigate();
  const columns = txnColumns({ accountId: id }).map((c) => ({ ...c, render: (t) => c.render(seenFrom(id, t)) }));
  return <Card flush><DataTable load={api.transactions} params={{ accountId: id }} initialSort={{ key: 'createdAt', order: 'desc' }} columns={columns} onRowClick={(t) => navigate(`/transactions/${t.id}`)} /></Card>;
}

function Statement({ id }) {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const q = useApi(api.statementPage, id, from, to);
  return (
    <div className="stack">
      <div className="row">
        <Field label="From" htmlFor="st-from"><input id="st-from" type="date" className="input" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="st-to"><input id="st-to" type="date" className="input" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
      </div>
      <ServerPage q={q} title="Account statement" />
    </div>
  );
}
