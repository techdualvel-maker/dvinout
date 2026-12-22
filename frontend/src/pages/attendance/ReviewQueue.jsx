import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import SessionModal from '../../components/attendance/SessionModal';
import { AttendanceTabs } from '../../components/attendance/SessionTable';
import { Button, Card, Chip, Empty, PageHead, PersonCell, QueryState, StatusChip } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { REVIEW_REASONS, SESSION_STATUS } from '../../lib/constants';
import { fmtDateTime, fmtDay } from '../../lib/format';
import { useApi } from '../../lib/hooks';

export default function ReviewQueue() {
  const { can } = useAuth();
  const query = useApi('/api/attendance/review', undefined, { refetchInterval: 60_000 });
  const [open, setOpen] = useState(null);
  return (
    <>
      <AttendanceTabs />
      <PageHead
        title="Needs review"
        subtitle="Sessions left open unusually long or reported as a missed clock-out. Nothing changes until someone confirms the real times."
      />
      <QueryState query={query}>
        {(data) => data.items.length ? (
          <div className="grid gap-3">
            {data.items.map((s) => (
              <Card key={s.id}>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="min-w-56 flex-1"><PersonCell person={s.employee} sub={fmtDay(s.work_date)} size="md" /></div>
                  <div className="min-w-56 flex-1 text-[13.5px]">
                    <div>Clocked in <b>{fmtDateTime(s.clock_in_at)}</b></div>
                    {s.proposed_clock_out_at && <div className="text-text-soft">Says they left {fmtDateTime(s.proposed_clock_out_at)}</div>}
                    {s.review_note && <div className="muted">“{s.review_note}”</div>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <StatusChip map={SESSION_STATUS} value={s.status} />
                    {s.review_reasons.map((r) => <Chip key={r} color="#d97706">{REVIEW_REASONS[r] || r}</Chip>)}
                  </div>
                  <Button variant={can('attendance.correct') ? 'gold' : 'default'} onClick={() => setOpen(s.id)}>
                    {can('attendance.correct') ? 'Review' : 'View'}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card><Empty icon={CheckCircle2} title="Nothing to review">Every attendance record is in order.</Empty></Card>
        )}
      </QueryState>
      <SessionModal sessionId={open} onClose={() => setOpen(null)} />
    </>
  );
}
