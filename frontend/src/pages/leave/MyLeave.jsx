import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { LeaveList, LeaveRequestForm, LeaveTabs } from '../../components/leave/LeaveParts';
import { Button, Card, Modal, PageHead, Progress, QueryState, Seg } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useApi } from '../../lib/hooks';

export default function MyLeave() {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [requesting, setRequesting] = useState(false);
  const [status, setStatus] = useState('');
  const balance = useApi('/api/leave/balance');
  const requests = useApi('/api/leave/requests', { scope: 'mine', status, page_size: 100 });

  return (
    <>
      <LeaveTabs />
      <PageHead
        title="My leave"
        subtitle="Request time off and follow its status."
        actions={<Button variant="gold" icon={Plus} onClick={() => setRequesting(true)}>Request leave</Button>}
      />
      <QueryState query={balance}>
        {(data) => (
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            {data.items.map((b) => (
              <div key={b.leave_type.id} className="flex flex-col gap-2.5 rounded-[18px] border border-line p-4">
                <div className="flex items-center gap-2 font-semibold">
                  <span className="size-2.5 rounded-full" style={{ background: b.leave_type.color }} />
                  {b.leave_type.name}
                </div>
                {b.allowance === null ? (
                  <>
                    <div className="font-display text-[24px] font-semibold">{b.used}<small className="ml-1 font-sans text-[13px] text-muted">days used in {data.year}</small></div>
                    <p className="muted">No yearly limit set.</p>
                  </>
                ) : (
                  <>
                    <div className="font-display text-[24px] font-semibold">{b.available}<small className="ml-1 font-sans text-[13px] text-muted">of {b.allowance} left</small></div>
                    <Progress value={(b.used / (b.allowance || 1)) * 100} color={b.leave_type.color} />
                    <p className="muted">{b.used} used{b.pending ? ` · ${b.pending} pending` : ''}</p>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </QueryState>
      <Card title="Requests" action={<Seg value={status} onChange={setStatus} options={[['', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']]} />}>
        <QueryState query={requests}>{(data) => <LeaveList items={data.items} />}</QueryState>
      </Card>
      <Modal open={requesting} onClose={() => setRequesting(false)} title="Request leave">
        <LeaveRequestForm
          onCancel={() => setRequesting(false)}
          onDone={() => {
            setRequesting(false);
            toast.ok('Request sent for approval.');
            queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/leave') });
          }}
        />
      </Modal>
    </>
  );
}
