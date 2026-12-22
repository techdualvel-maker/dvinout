/* eslint-disable react-refresh/only-export-components */
import { CalendarCheck2, ClipboardCheck, Clock, Radio } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { liveSession } from '../../lib/attendance';
import { SESSION_STATUS } from '../../lib/constants';
import { fmtDay, fmtDuration, fmtTime } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { Chip, Empty, PersonCell, StatusChip, SubTabs } from '../ui';

export function AttendanceTabs() {
  const { can } = useAuth();
  return (
    <SubTabs items={[
      { to: '/attendance', label: 'My attendance', icon: Clock },
      { to: '/attendance/team', label: 'Team now', icon: Radio, show: can('attendance.view_all') },
      { to: '/attendance/records', label: 'All records', icon: CalendarCheck2, show: can('attendance.view_all') },
      { to: '/attendance/review', label: 'Needs review', icon: ClipboardCheck, show: can('attendance.view_all', 'attendance.correct') },
    ]} />
  );
}

export default function SessionTable({ sessions, onOpen, showEmployee = false }) {
  const now = useNow(30_000);
  if (!sessions.length) return <Empty title="No attendance in this period" />;
  return (
    <div className="overflow-x-auto">
      <table className="data-table min-w-[780px]">
        <thead>
          <tr>
            {showEmployee && <th>Employee</th>}
            <th>Date</th>
            <th>Clock-in</th>
            <th>Clock-out</th>
            <th className="text-right">Session</th>
            <th className="text-right">Breaks</th>
            <th className="text-right">Net working</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => {
            const live = liveSession(s, now);
            return (
              <tr key={s.id} className="clickable" onClick={() => onOpen(s.id)}>
                {showEmployee && <td><PersonCell person={s.employee} sub={s.employee?.code} /></td>}
                <td className="whitespace-nowrap"><b>{fmtDay(s.work_date)}</b></td>
                <td className="whitespace-nowrap">{fmtTime(s.clock_in_at)}</td>
                <td className="whitespace-nowrap">{s.clock_out_at ? fmtTime(s.clock_out_at) : <span className="muted">{s.status === 'open' ? 'Working' : 'Not recorded'}</span>}</td>
                <td className="text-right tabular-nums">{fmtDuration(live.total)}</td>
                <td className="text-right tabular-nums">{fmtDuration(live.breaks)} <span className="muted">· {s.break_count}</span></td>
                <td className="text-right font-semibold tabular-nums">{fmtDuration(live.net)}</td>
                <td>
                  <span className="flex flex-wrap gap-1.5">
                    <StatusChip map={SESSION_STATUS} value={s.status} />
                    {s.review_status === 'pending' && <Chip color="#d97706">Review</Chip>}
                    {s.corrected && <Chip color="#7c3aed">Corrected</Chip>}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
