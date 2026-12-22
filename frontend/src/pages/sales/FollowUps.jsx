import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import LeadModal from '../../components/sales/LeadModal';
import SalesTabs from '../../components/sales/SalesTabs';
import { Card, Empty, PageHead, QueryState, Seg, Toolbar, cx } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useStageMap } from '../../components/ui/pickers';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDay, fmtTime } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { StageChip } from '../../components/sales/LeadModal';

export default function FollowUps() {
  const { can } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const stages = useStageMap();
  const [when, setWhen] = useState('today');
  const [scope, setScope] = useState('mine');
  const [params, setParams] = useSearchParams();
  const query = useApi('/api/leads/follow-ups', { when, scope });

  const markDone = async (f, done) => {
    try {
      await api(`/api/leads/follow-ups/${f.id}`, { method: 'PATCH', body: { done } });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/leads') || String(q.queryKey[0]).startsWith('/api/dashboard') });
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <SalesTabs />
      <PageHead title="Follow-ups" subtitle="Calls and meetings promised to leads. You get a reminder shortly before each one." />
      <Card>
        <Toolbar>
          <Seg value={when} onChange={setWhen} options={[['overdue', 'Overdue'], ['today', 'Today'], ['upcoming', 'Upcoming'], ['all', 'All open']]} />
          {can('leads.view_all') && <Seg value={scope} onChange={setScope} options={[['mine', 'My leads'], ['all', 'Everyone']]} />}
        </Toolbar>
        <QueryState query={query}>
          {(items) => items.length ? (
            <ul className="grid gap-2">
              {items.map((f) => {
                const overdue = Date.parse(f.due_at) < Date.now();
                return (
                  <li key={f.id} className="flex flex-wrap items-center gap-3.5 rounded-[14px] bg-soft py-2.75 pr-3.5 pl-2.75">
                    <span className={cx('min-w-21 rounded-[10px] bg-surface px-2.5 py-2 text-center text-[12.5px] font-semibold', overdue && 'text-danger')}>
                      {fmtTime(f.due_at)}
                      <span className="block text-[11px] font-medium text-muted">{fmtDay(f.due_at)}</span>
                    </span>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setParams({ open: f.lead.id })}>
                      <b className="block hover:text-gold-ink">{f.summary}</b>
                      <span className="muted">{f.lead.name}{f.lead.company ? ` · ${f.lead.company}` : ''}{scope === 'all' && f.lead.assignee ? ` · ${f.lead.assignee.name}` : ''}</span>
                    </button>
                    <StageChip stage={stages[f.lead.status]} />
                    <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium">
                      <input type="checkbox" className="size-4.25 accent-gold" checked={f.done} onChange={(e) => markDone(f, e.target.checked)} />
                      Done
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : <Empty icon={CalendarCheck} title="No follow-ups here">Schedule them from a lead.</Empty>}
        </QueryState>
      </Card>
      <LeadModal leadId={params.get('open')} onClose={() => setParams({})} />
    </>
  );
}
