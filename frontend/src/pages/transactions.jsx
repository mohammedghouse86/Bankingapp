import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftRight, CheckCircle2, Search } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Async, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, PageHeader, ServerPage, label, money, useApi, useDebounced, useForm, useToast } from '../ui';
import { acctName, txnColumns } from './common';

export function TransactionsList() {
  const { isCustomer, role } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const s = useDebounced(search);
  return (
    <>
      <PageHeader title="Transactions" subtitle={isCustomer ? 'Activity across all of your accounts.' : role === 'super_admin' ? 'Transactions in every branch.' : 'Transactions involving your branch.'} />
      <Card flush title={(
        <div className="filters">
          <div className="input-prefix search"><span><Search size={14} /></span><input className="input" placeholder="Reference or description" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search transactions" /></div>
          <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">All types</option>{['deposit', 'withdrawal', 'transfer', 'reversal', 'fee', 'interest'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['completed', 'pending_approval', 'rejected', 'reversed', 'cancelled'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
      )}>
        <DataTable load={api.transactions} params={{ search: s, type, status, from, to }} initialSort={{ key: 'createdAt', order: 'desc' }} columns={txnColumns({ staff: !isCustomer })} onRowClick={(t) => navigate(`/transactions/${t.id}`)} />
      </Card>
    </>
  );
}

export function Receipt() {
  const { id } = useParams();
  const q = useApi(api.receiptPage, id);
  return (
    <>
      <PageHeader title="Transaction" crumbs={[{ label: 'Transactions', to: '/transactions' }, { label: 'Receipt' }]} />
      <ServerPage q={q} title="Transaction receipt" />
    </>
  );
}

const newKey = () => `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;

export function Transfer() {
  const toast = useToast();
  const accounts = useApi(api.accounts, { pageSize: 100 });
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);
  const key = useRef(newKey());
  const f = useForm({ sourceAccountId: '', destinationAccountId: '', amount: '', description: '' });
  const v = f.values;
  const list = accounts.data || [];
  const usable = list.filter((a) => a.status === 'active' && a.type !== 'fixed_deposit');
  const byId = (id) => list.find((a) => String(a.id) === id);

  const send = async () => {
    const body = { sourceAccountId: Number(v.sourceAccountId), destinationAccountId: Number(v.destinationAccountId), amount: Number(v.amount) };
    if (v.description) body.description = v.description;
    const r = await api.transfer(body, key.current);
    key.current = newKey();
    setResult(r.data);
    toast.success('Transfer sent', r.data.reference);
    accounts.reload();
  };

  if (result) {
    return (
      <>
        <PageHeader title="Transfer money" />
        <Card>
          <div className="stack" style={{ alignItems: 'center', textAlign: 'center', padding: 24 }}>
            <CheckCircle2 size={44} color="var(--accent)" />
            <h2>Transfer complete</h2>
            <p className="muted" style={{ margin: 0 }}>{money(result.amount)} · <span className="mono">{result.reference}</span></p>
            <div className="row"><Link className="btn btn-secondary" to={`/transactions/${result.id}`}>View receipt</Link><Button onClick={() => { setResult(null); f.setValues({ ...v, amount: '', description: '' }); }}>Make another transfer</Button></div>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Transfer money" subtitle="Move money between your own accounts." />
      <Card>
        <Async q={accounts}>{() => (usable.length < 2 ? <EmptyState title="No eligible accounts" message="You need two active checking or savings accounts to transfer money." /> : (
          <form className="form" onSubmit={f.submit(async () => { setConfirming(true); })}>
            <Field label="From" htmlFor="tr-from" error={f.errors.sourceAccountId}>
              <select id="tr-from" className="select" value={v.sourceAccountId} onChange={f.set('sourceAccountId')} required>
                <option value="">Choose an account…</option>
                {usable.map((a) => <option key={a.id} value={a.id}>{acctName(a)} — available {money(a.availableBalance)}</option>)}
              </select>
            </Field>
            <Field label="To" htmlFor="tr-to" error={f.errors.destinationAccountId}>
              <select id="tr-to" className="select" value={v.destinationAccountId} onChange={f.set('destinationAccountId')} required>
                <option value="">Choose an account…</option>
                {usable.filter((a) => String(a.id) !== v.sourceAccountId).map((a) => <option key={a.id} value={a.id}>{acctName(a)}</option>)}
              </select>
            </Field>
            <div className="form-grid">
              <Field label="Amount" htmlFor="tr-amount" error={f.errors.amount}><div className="input-prefix"><span>$</span><input id="tr-amount" type="number" step="0.01" min="0.01" className="input" value={v.amount} onChange={f.set('amount')} required /></div></Field>
              <Field label="Note (optional)" htmlFor="tr-note"><input id="tr-note" className="input" maxLength={140} value={v.description} onChange={f.set('description')} /></Field>
            </div>
            <Alert>{f.formError}</Alert>
            <Button type="submit" loading={f.busy}><ArrowLeftRight size={16} />Review transfer</Button>
          </form>
        ))}</Async>
      </Card>
      {confirming && (
        <ConfirmDialog title="Confirm transfer" confirmLabel="Send money" onClose={() => setConfirming(false)} onConfirm={send}>
          <dl className="dl">
            <dt>From</dt><dd>{acctName(byId(v.sourceAccountId))}</dd>
            <dt>To</dt><dd>{acctName(byId(v.destinationAccountId))}</dd>
            <dt>Amount</dt><dd><b>{money(Number(v.amount))}</b></dd>
          </dl>
        </ConfirmDialog>
      )}
    </>
  );
}
