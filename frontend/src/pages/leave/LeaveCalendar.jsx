import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { LeaveTabs } from '../../components/leave/LeaveParts';
import { Card, Chip, IconButton, PageHead, QueryState, cx } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { tint } from '../../lib/constants';
import { monthStr, todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function LeaveCalendar() {
  const { can } = useAuth();
  const [month, setMonth] = useState(monthStr());
  const query = useApi('/api/leave/calendar', { month });
  const today = todayStr();
  const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <LeaveTabs />
      <PageHead
        title="Leave calendar"
        subtitle={can('leave.view_all', 'leave.approve') ? 'Approved and pending leave across the company, with holidays.' : 'Your leave and company holidays.'}
        actions={
          <div className="flex items-center gap-2">
            <IconButton icon={ChevronLeft} label="Previous month" onClick={() => setMonth((m) => shiftMonth(m, -1))} />
            <b className="min-w-36 text-center">{label}</b>
            <IconButton icon={ChevronRight} label="Next month" onClick={() => setMonth((m) => shiftMonth(m, 1))} />
          </div>
        }
      />
      <QueryState query={query}>
        {(data) => {
          const [y, m] = month.split('-').map(Number);
          const first = new Date(Date.UTC(y, m - 1, 1));
          const lead = (first.getUTCDay() + 6) % 7; // Monday-first grid
          const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
          const cells = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
          const holidays = Object.fromEntries(data.holidays.map((h) => [h.date, h]));
          return (
            <Card>
              <div className="overflow-x-auto">
                <div className="grid min-w-[760px] grid-cols-7 gap-1.5">
                  {DAY_NAMES.map((d) => <div key={d} className="px-2 pb-1 text-[12px] font-semibold text-muted">{d}</div>)}
                  {cells.map((day, i) => {
                    if (!day) return <div key={`blank-${i}`} />;
                    const weekday = (lead + Number(day.slice(8)) - 1) % 7;
                    const weekend = data.weekend_days.includes(weekday);
                    const holiday = holidays[day];
                    const leaves = data.requests.filter((r) => r.start_date <= day && r.end_date >= day);
                    return (
                      <div key={day} className={cx('min-h-24 rounded-xl border p-1.5', day === today ? 'border-gold' : 'border-line-soft', (weekend || holiday) && 'bg-soft')}>
                        <div className={cx('mb-1 text-[12px] font-semibold', day === today ? 'text-gold-ink' : 'text-text-soft')}>{Number(day.slice(8))}</div>
                        {holiday && <div className="mb-1 truncate rounded-md bg-gold-tint px-1.5 py-0.5 text-[11px] font-semibold text-gold-ink" title={holiday.name}>{holiday.name}</div>}
                        {leaves.slice(0, 3).map((r) => (
                          <div key={r.id} title={`${r.employee?.name} · ${r.leave_type?.name} (${r.status})`}
                            className={cx('mb-0.5 truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium', r.status === 'pending' && 'border border-dashed')}
                            style={{ background: tint(r.leave_type?.color || '#64748b', 0.15), borderColor: r.leave_type?.color }}>
                            {r.employee?.name?.split(' ')[0]}
                          </div>
                        ))}
                        {leaves.length > 3 && <div className="text-[11px] text-muted">+{leaves.length - 3} more</div>}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                <Chip color="#c9a13b">Holiday</Chip>
                <span>Dashed outline = pending</span>
                <span>· {data.requests.length} leave request(s) this month</span>
              </div>
            </Card>
          );
        }}
      </QueryState>
    </>
  );
}
