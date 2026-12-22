import { Download } from 'lucide-react';
import { useState } from 'react';
import ClockWidget from '../../components/attendance/ClockWidget';
import SessionModal from '../../components/attendance/SessionModal';
import SessionTable, { AttendanceTabs } from '../../components/attendance/SessionTable';
import { DateRange, rangeFor } from '../../components/ui/DateRange';
import { Button, Card, Loading, PageHead, Pagination, QueryState, Toolbar } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDuration, todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

export default function MyAttendance() {
  const { me } = useAuth();
  const toast = useFeedback();
  const current = useApi('/api/attendance/current', undefined, { refetchInterval: 60_000 });
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState(todayStr(-13));
  const [to, setTo] = useState(todayStr());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const range = rangeFor(preset, from, to);
  const history = useApi('/api/attendance', { ...range, page, page_size: 25 });
  const report = useApi('/api/reports/attendance/employee', { employee_id: me.id, ...range });

  return (
    <>
      <AttendanceTabs />
      <PageHead
        title="My attendance"
        subtitle="Clock in, take breaks and clock out whenever your work needs it. There are no fixed hours."
      />
      {current.data ? <ClockWidget data={current.data} /> : <Loading />}

      <Card
        title="History"
        action={
          <Button size="sm" icon={Download} onClick={() => download('/api/reports/attendance/employee', { employee_id: me.id, ...range, format: 'csv' }).catch(toast.error)}>
            CSV
          </Button>
        }
      >
        <Toolbar>
          <DateRange {...{ preset, setPreset, from, setFrom, to, setTo }} onChange={() => setPage(1)} />
          {report.data && (
            <span className="muted ml-auto">
              {report.data.items.length} day(s) · net <b className="text-text">{fmtDuration(report.data.totals.net_work_seconds)}</b>
              {' '}· breaks {fmtDuration(report.data.totals.total_break_seconds)}
            </span>
          )}
        </Toolbar>
        <QueryState query={history}>
          {(data) => (
            <>
              <SessionTable sessions={data.items} onOpen={setOpen} />
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
      <SessionModal sessionId={open} onClose={() => setOpen(null)} />
    </>
  );
}
