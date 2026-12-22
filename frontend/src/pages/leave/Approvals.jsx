import { useState } from 'react';
import { LeaveList, LeaveTabs } from '../../components/leave/LeaveParts';
import { Card, PageHead, Pagination, QueryState, Seg, Toolbar } from '../../components/ui';
import { PersonSelect } from '../../components/ui/pickers';
import { useAuth } from '../../lib/auth';
import { useApi } from '../../lib/hooks';

export default function Approvals() {
  const { can } = useAuth();
  const everyone = can('leave.approve', 'leave.view_all');
  const [status, setStatus] = useState('pending');
  const [employee, setEmployee] = useState('');
  const [page, setPage] = useState(1);
  const query = useApi('/api/leave/requests', {
    scope: everyone ? 'all' : 'team', status, employee_id: employee, page, page_size: 30,
  });

  return (
    <>
      <LeaveTabs />
      <PageHead
        title="Leave approvals"
        subtitle={everyone ? 'Requests from across the company.' : 'Requests from people who report to you.'}
      />
      <Card>
        <Toolbar>
          <Seg value={status} onChange={(v) => { setStatus(v); setPage(1); }}
            options={[['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['', 'All']]} />
          {everyone && (
            <PersonSelect className="input-pill h-10 w-auto min-w-48" placeholder="Everyone" value={employee}
              onChange={(e) => { setEmployee(e.target.value); setPage(1); }} />
          )}
        </Toolbar>
        <QueryState query={query}>
          {(data) => (
            <>
              <LeaveList items={data.items} showEmployee />
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </>
  );
}
