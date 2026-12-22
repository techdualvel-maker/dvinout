import { AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, ListChecks, Plane } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import ClockWidget from '../../components/attendance/ClockWidget';
import StageTiles from '../../components/sales/StageTiles';
import {
  Card, Chip, Empty, Loading, MoreLink, PageHead, Progress, QueryState, Seg, StatCard, StatusChip, cx,
} from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { LEAVE_STATUS, PROJECT_STATUS, TASK_STATUS } from '../../lib/constants';
import { fmtDate, fmtDay, fmtRelative, fmtTime } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { HrBoard, OverviewBoard, ProjectsBoard, SalesBoard } from './Boards';

const BOARD_LABELS = { overview: 'Overview', me: 'My day', hr: 'HR', sales: 'Sales', projects: 'Projects' };

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

function MyDay() {
  const query = useApi('/api/dashboard/me', undefined, { refetchInterval: 120_000 });
  const current = useApi('/api/attendance/current', undefined, { refetchInterval: 60_000 });
  return (
    <>
      {current.data ? <ClockWidget data={current.data} compact /> : <Loading />}
      <QueryState query={query}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard icon={ListChecks} color="#2563eb" title="Open tasks" value={d.tasks.open} link={<MoreLink to="/tasks">Tasks</MoreLink>} />
              <StatCard icon={AlertTriangle} color="#dc2626" title="Overdue" value={d.tasks.overdue} link={<MoreLink to="/tasks?due=overdue">View</MoreLink>} />
              <StatCard icon={CalendarClock} color="#d97706" title="Due today" value={d.tasks.due_today} link={<MoreLink to="/tasks?due=today">View</MoreLink>} />
              <StatCard icon={CheckCircle2} color="#7c3aed" title="Waiting for review" value={d.tasks.in_review} />
            </div>

            <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-2">
              <Card title="My tasks" icon={ListChecks} iconColor="#2563eb" action={<MoreLink to="/tasks" />}>
                {d.tasks.items.length ? (
                  <ul className="grid gap-2">
                    {d.tasks.items.map((t) => (
                      <li key={t.id}>
                        <Link to={`/tasks/${t.id}`} className="flex items-center gap-3 rounded-[14px] bg-soft px-3.5 py-2.75 hover:bg-track">
                          <span className="min-w-0 flex-1">
                            <b className="block truncate">{t.title}</b>
                            <span className={cx('muted', t.overdue && 'font-semibold text-danger')}>
                              {t.project_name || 'No project'}{t.due_date ? ` · due ${fmtDate(t.due_date)}` : ''}
                            </span>
                          </span>
                          <StatusChip map={TASK_STATUS} value={t.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <Empty icon={CheckCircle2} title="No open tasks" />}
              </Card>

              <Card title="Upcoming deadlines" icon={CalendarDays} iconColor="#d97706">
                {d.deadlines.length ? (
                  <ul className="grid gap-2">
                    {d.deadlines.map((x) => (
                      <li key={`${x.kind}-${x.id}`}>
                        <Link to={`/${x.kind === 'task' ? 'tasks' : 'projects'}/${x.id}`} className="flex items-center gap-3.5 rounded-[14px] bg-soft py-2.75 pr-3.5 pl-2.75 hover:bg-track">
                          <span className={cx('min-w-21 rounded-[10px] bg-surface px-2.5 py-2 text-center text-[12.5px] font-semibold', x.overdue && 'text-danger')}>{fmtDay(x.date)}</span>
                          <span className="min-w-0 flex-1"><b className="block truncate">{x.title}</b><span className="muted">{x.kind === 'task' ? 'Task' : 'Project'}{x.overdue ? ' · overdue' : ''}</span></span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <Empty title="Nothing due in the next week" />}
              </Card>

              {d.projects.length > 0 && (
                <Card title="My projects" action={<MoreLink to="/projects" />}>
                  <ul className="grid gap-3">
                    {d.projects.map((p) => (
                      <li key={p.id}>
                        <Link to={`/projects/${p.id}`} className="grid gap-1.5 rounded-xl px-1 py-1 hover:bg-soft">
                          <span className="flex items-center justify-between gap-2">
                            <b className="truncate">{p.name}{p.is_manager && <span className="muted font-normal"> · you manage</span>}</b>
                            <StatusChip map={PROJECT_STATUS} value={p.status} />
                          </span>
                          <Progress value={p.progress} />
                          <span className="muted">{p.progress}% · {p.task_completed}/{p.task_total} tasks{p.deadline ? ` · due ${fmtDate(p.deadline)}` : ''}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              {d.leads && (
                <Card title="My leads" action={<MoreLink to="/leads" />}>
                  <StageTiles stages={d.leads.by_status} compact />
                  <div className="mt-4">
                    <div className="label">Follow-ups due</div>
                    {d.leads.follow_ups.length ? (
                      <ul className="grid gap-1.5">
                        {d.leads.follow_ups.map((f) => (
                          <li key={f.id}>
                            <Link to={`/leads?open=${f.lead_id}`} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-soft">
                              <span className={cx('min-w-16 text-[12.5px] font-semibold', f.overdue && 'text-danger')}>{f.overdue ? fmtDay(f.due_at) : fmtTime(f.due_at)}</span>
                              <span className="min-w-0 flex-1 truncate"><b>{f.summary}</b> <span className="muted">· {f.lead_name}</span></span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="muted">Nothing due today.</p>}
                  </div>
                </Card>
              )}

              <Card title="My leave" icon={Plane} iconColor="#0891b2" action={<MoreLink to="/leave">Leave</MoreLink>}>
                {d.leave.length ? (
                  <ul className="grid gap-2">
                    {d.leave.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3.5 py-2.5">
                        <span><b>{r.leave_type}</b> <span className="muted">· {fmtDate(r.start_date)}{r.end_date !== r.start_date ? ` – ${fmtDate(r.end_date)}` : ''}</span></span>
                        <StatusChip map={LEAVE_STATUS} value={r.status} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No leave requests.</p>}
              </Card>

              <Card title="Notifications" action={<MoreLink to="/notifications" />}>
                {d.notifications.length ? (
                  <ul className="grid gap-2">
                    {d.notifications.map((n) => (
                      <li key={n.id}>
                        <Link to={n.link || '/notifications'} className="block rounded-xl px-2 py-1.5 hover:bg-soft">
                          <b className="block">{n.title}</b>
                          <span className="muted">{n.body ? `${n.body} · ` : ''}{fmtRelative(n.created_at)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">You're all caught up.</p>}
              </Card>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}

export default function Dashboard() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const boards = useApi('/api/dashboard', undefined, { staleTime: 300_000 });
  const available = boards.data?.available || ['me'];
  const view = available.includes(params.get('view')) ? params.get('view') : available[0];
  const firstName = (me.employee?.name || '').split(/\s+/)[0];
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <>
      <PageHead title={<>{greeting()}, {firstName} <span aria-hidden="true">👋</span></>} subtitle={today}>
        {me.company?.name && <Chip className="mt-2">{me.company.name}</Chip>}
      </PageHead>
      {available.length > 1 && (
        <Seg value={view} onChange={(v) => setParams({ view: v }, { replace: true })} options={available.map((k) => [k, BOARD_LABELS[k]])} className="w-fit" />
      )}
      {boards.isLoading ? <Loading /> : (
        <>
          {view === 'me' && <MyDay />}
          {view === 'overview' && <OverviewBoard />}
          {view === 'hr' && <HrBoard />}
          {view === 'sales' && <SalesBoard />}
          {view === 'projects' && <ProjectsBoard />}
        </>
      )}
    </>
  );
}
