import { useNavigate } from 'react-router-dom';
import { ArrowLeftRight, Wallet } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Button, PageHeader, ServerPage, useApi } from '../ui';

export function Dashboard() {
  const { user, isCustomer } = useAuth();
  const navigate = useNavigate();
  const q = useApi(api.dashboardPage);
  return (
    <>
      <PageHeader title={`Welcome, ${user.firstName}`}
        subtitle={isCustomer ? 'An overview of your finances.' : user.branchName ? `${user.branchName} branch overview.` : 'Overview of all branches.'}
        actions={isCustomer
          ? <Button onClick={() => navigate('/transfer')}><ArrowLeftRight size={16} />Transfer money</Button>
          : <Button onClick={() => navigate('/accounts')}><Wallet size={16} />View accounts</Button>} />
      <ServerPage q={q} title="Dashboard" />
    </>
  );
}
