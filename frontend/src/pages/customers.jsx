import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Card, DataTable, PageHeader, StatusBadge, fmtDate, initials, label, useApi, useDebounced } from '../ui';
import { accountColumns } from './accounts';

export function CustomersList() {
  const { role } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const s = useDebounced(search);
  return (
    <>
      <PageHeader title="Customers" subtitle={role === 'super_admin' ? 'All customers across every branch.' : 'Customers of your branch.'} />
      <Card flush title={(
        <div className="filters">
          <div className="input-prefix search"><span><Search size={14} /></span><input className="input" placeholder="Name, email, phone or customer #" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" /></div>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['active', 'pending_verification', 'suspended', 'closed'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
        </div>
      )}>
        <DataTable load={api.customers} params={{ search: s, status }} initialSort={{ key: 'name', order: 'asc' }} onRowClick={(c) => navigate(`/customers/${c.id}`)}
          columns={[
            { key: 'name', label: 'Customer', sort: 'name', render: (c) => <div className="row" style={{ flexWrap: 'nowrap' }}><span className="avatar">{initials(c.firstName, c.lastName)}</span><div><div style={{ fontWeight: 600 }}>{c.fullName}</div><div className="subtle">{c.email}</div></div></div> },
            { key: 'customerNumber', label: 'Customer #', sort: 'customerNumber', render: (c) => <span className="mono">{c.customerNumber}</span> },
            { key: 'branchName', label: 'Branch' },
            { key: 'accountCount', label: 'Accounts', num: true },
            { key: 'status', label: 'Status', sort: 'status', render: (c) => <StatusBadge status={c.status} /> },
            { key: 'createdAt', label: 'Since', sort: 'createdAt', render: (c) => fmtDate(c.createdAt) },
          ]} />
      </Card>
    </>
  );
}

export function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useApi(api.customer, id);
  return (
    <Async q={q}>{(c) => (
      <>
        <PageHeader title={c.fullName} subtitle={`${c.customerNumber} · ${c.branchName}`} crumbs={[{ label: 'Customers', to: '/customers' }, { label: c.fullName }]} actions={<StatusBadge status={c.status} />} />
        <div className="stack">
          <Card title="Profile">
            <dl className="dl">
              <dt>Email</dt><dd>{c.email}</dd>
              <dt>Phone</dt><dd>{c.phone}</dd>
              <dt>Date of birth</dt><dd>{c.dateOfBirth}</dd>
              <dt>Address</dt><dd>{`${c.address.line1}, ${c.address.city}, ${c.address.state} ${c.address.postalCode}`}</dd>
              <dt>Occupation</dt><dd>{c.occupation || '—'}</dd>
              <dt>Identity check</dt><dd><StatusBadge status={c.kycStatus} /></dd>
            </dl>
          </Card>
          <Card title="Accounts" flush>
            <DataTable load={api.accounts} params={{ customerId: c.id }} columns={accountColumns} onRowClick={(a) => navigate(`/accounts/${a.id}`)} />
          </Card>
        </div>
      </>
    )}</Async>
  );
}
