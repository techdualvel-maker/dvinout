import { Download } from 'lucide-react';
import { useState } from 'react';
import SessionModal from '../../components/attendance/SessionModal';
import SessionTable, { AttendanceTabs } from '../../components/attendance/SessionTable';
import { Button, Card, FilterSelect, PageHead, Pagination, QueryState, Toolbar } from '../../components/ui';
import { DateRange, rangeFor } from '../../components/ui/DateRange';
import { useFeedback } from '../../components/ui/feedback';
import { DepartmentSelect, PersonSelect } from '../../components/ui/pickers';
import { download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

export default function Records() {
  const { can } = useAuth();
  const toast = useFeedback();
  const [preset, setPreset] = useState('week');
  const [from, setFrom] = useState(todayStr(-6));
  const [to, setTo] = useState(todayStr());
  const [employee, setEmployee] = useState('');
  const [department, setDepartment] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const range = rangeFor(preset, from, to);
  const flag = status.startsWith('flag:') ? status.slice(5) : '';
  const query = useApi('/api/attendance', {
    ...range, employee_id: employee, department_id: department, page, page_size: 50,
    status: flag ? '' : status,
    review: flag === 'review' ? 'pending' : '',
    corrected: flag === 'corrected' ? 'true' : '',
  });
  const reset = () => setPage(1);

  return (
    <>
      <AttendanceTabs />
      <PageHead
        title="All attendance"
        subtitle="Every recorded session. Hours are flexible, so this shows what happened, not who was early or late."
        actions={can('reports.attendance') && (
          <Button icon={Download} onClick={() => download('/api/reports/attendance/summary', { ...range, department_id: department, format: 'csv' }).catch(toast.error)}>
            Summary CSV
          </Button>
        )}
      />
      <Card>
        <Toolbar>
          <DateRange {...{ preset, setPreset, from, setFrom, to, setTo }} onChange={reset} />
          <PersonSelect className="input-pill h-10 w-auto min-w-44 max-sm:flex-1" placeholder="Everyone" value={employee} onChange={(e) => { setEmployee(e.target.value); reset(); }} />
          <DepartmentSelect className="input-pill h-10 w-auto min-w-40 max-sm:flex-1" placeholder="All departments" value={department} onChange={(e) => { setDepartment(e.target.value); reset(); }} />
          <FilterSelect label="Status" value={status} onChange={(v) => { setStatus(v); reset(); }}>
            <option value="">Any status</option>
            <option value="open">In progress</option>
            <option value="closed">Completed</option>
            <option value="unresolved">Missing clock-out</option>
            <option value="flag:review">Needs review</option>
            <option value="flag:corrected">Corrected</option>
          </FilterSelect>
        </Toolbar>
        <QueryState query={query}>
          {(data) => (
            <>
              <SessionTable sessions={data.items} onOpen={setOpen} showEmployee />
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
      <SessionModal sessionId={open} onClose={() => setOpen(null)} />
    </>
  );
}
