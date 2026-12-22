import { Coffee, Moon, Timer } from 'lucide-react';
import { useState } from 'react';
import SessionModal from '../../components/attendance/SessionModal';
import { AttendanceTabs } from '../../components/attendance/SessionTable';
import { Avatar, Chip, Dot, Empty, PageHead, QueryState, SearchBox, Seg, StatCard, Toolbar } from '../../components/ui';
import { liveSession } from '../../lib/attendance';
import { ATTENDANCE_STATES } from '../../lib/constants';
import { fmtDuration, fmtTime } from '../../lib/format';
import { useApi, useNow } from '../../lib/hooks';

export default function TeamBoard() {
  const query = useApi('/api/attendance/live', undefined, { refetchInterval: 30_000 });
  const now = useNow(1000, query.data?.server_time);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);

  return (
    <>
      <AttendanceTabs />
      <PageHead title="Team now" subtitle="Who is working, on a break or off duty right now. Refreshes every 30 seconds." />
      <QueryState query={query}>
        {(data) => {
          const rows = data.items.filter((r) => (filter === 'all' || r.state === filter)
            && (!q || r.employee.name.toLowerCase().includes(q.toLowerCase())));
          return (
            <>
              <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                <StatCard icon={Timer} color={ATTENDANCE_STATES.working.color} title="Working" value={data.counts.working} onClick={() => setFilter('working')} />
                <StatCard icon={Coffee} color={ATTENDANCE_STATES.on_break.color} title="On break" value={data.counts.on_break} onClick={() => setFilter('on_break')} />
                <StatCard icon={Moon} color={ATTENDANCE_STATES.off_duty.color} title="Off duty" value={data.counts.off_duty} onClick={() => setFilter('off_duty')} />
              </div>
              <Toolbar>
                <SearchBox value={q} onChange={setQ} placeholder="Find a person" />
                <Seg value={filter} onChange={setFilter} options={[['all', 'Everyone'], ['working', 'Working'], ['on_break', 'On break'], ['off_duty', 'Off duty']]} />
              </Toolbar>
              {rows.length ? (
                <div className="-mt-1 grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                  {rows.map((r) => {
                    const state = ATTENDANCE_STATES[r.state];
                    const live = r.session ? liveSession(r.session, now) : null;
                    return (
                      <button
                        key={r.employee.id}
                        type="button"
                        disabled={!r.session}
                        onClick={() => setOpen(r.session.id)}
                        className="flex items-center gap-3 rounded-[18px] border border-line bg-surface p-3.5 text-left enabled:hover:border-line-strong disabled:cursor-default"
                      >
                        <Avatar name={r.employee.name} photo={r.employee.photo_url} color={r.state === 'off_duty' ? undefined : state.color} />
                        <span className="min-w-0 flex-1">
                          <b className="block truncate">{r.employee.name}</b>
                          <span className="muted block truncate">{r.employee.designation || r.employee.code}</span>
                          <span className="mt-1 flex items-center gap-2 text-[12.5px]">
                            <Dot color={state.color} pulse={r.state !== 'off_duty'} />
                            <span className="font-semibold" style={{ color: state.color }}>{state.label}</span>
                            {r.since && <span className="muted">since {fmtTime(r.since)}</span>}
                          </span>
                        </span>
                        {live && (
                          <span className="text-right">
                            <b className="block font-mono text-[13px] tabular-nums">
                              {fmtDuration(r.state === 'on_break' ? live.currentBreak : live.net, { clock: true })}
                            </b>
                            <span className="muted text-[11.5px]">{r.state === 'on_break' ? 'this break' : 'net this session'}</span>
                            {r.session.review_status === 'pending' && <Chip color="#d97706" className="mt-1">Review</Chip>}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : <Empty title="Nobody matches" />}
            </>
          );
        }}
      </QueryState>
      <SessionModal sessionId={open} onClose={() => setOpen(null)} />
    </>
  );
}
