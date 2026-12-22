import {
  AlertTriangle, BadgeCheck, Briefcase, CalendarClock, ClipboardCheck, Coffee, FolderKanban, IndianRupee, ListChecks,
  Pause, Plane, Target, Timer, TrendingUp, Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { BarList, DailyHoursChart, MonthlyLeadsChart, WonValueChart } from '../../components/charts';
import StageTiles from '../../components/sales/StageTiles';
import {
  Avatar, Card, Chip, Empty, MoreLink, PersonCell, Progress, QueryState, StatCard, StatRow, StatusChip, cx,
} from '../../components/ui';
import { REVIEW_REASONS, TASK_STATUS } from '../../lib/constants';
import { fmtDate, fmtDay, fmtDuration, fmtTime, money } from '../../lib/format';
import { useApi } from '../../lib/hooks';

function PeopleChips({ people, empty, color }) {
  if (!people.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {people.map((p) => (
        <li key={p.id} className="inline-flex items-center gap-2 rounded-full bg-soft py-1 pr-3 pl-1">
          <Avatar name={p.name} photo={p.photo_url} size="xs" color={color} />
          <span className="text-[13px] font-medium">{p.name}</span>
          {p.since && <span className="muted text-[12px]">{fmtTime(p.since)}</span>}
        </li>
      ))}
    </ul>
  );
}

export function OverviewBoard() {
  const query = useApi('/api/dashboard/overview', undefined, { refetchInterval: 120_000 });
  return (
    <QueryState query={query}>
      {(d) => (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
            <StatCard icon={Users} title="Employees" value={d.employees.active} unit="active"
              footer={<StatRow label="Total profiles" value={d.employees.total} />} link={<MoreLink to="/people">People</MoreLink>} />
            <StatCard icon={Timer} color="#16a34a" title="Working now" value={d.attendance.working}
              footer={<><StatRow label="On break" value={d.attendance.on_break} /><StatRow label="Off duty" value={d.attendance.off_duty} /></>}
              link={<MoreLink to="/attendance/team">Live</MoreLink>} />
            <StatCard icon={ClipboardCheck} color="#d97706" title="To review" value={d.attendance.needs_review} unit="sessions"
              link={<MoreLink to="/attendance/review">Review</MoreLink>} />
            <StatCard icon={Plane} color="#0891b2" title="Leave requests" value={d.leave.pending} unit="pending"
              link={<MoreLink to="/leave/approvals">Approve</MoreLink>} />
            <StatCard icon={Target} color="#2563eb" title="Leads" value={d.leads.total}
              footer={<><StatRow label="Won deals" value={d.leads.won} /><Progress value={d.leads.total ? (d.leads.won / d.leads.total) * 100 : 0} color="#16a34a" /></>}
              link={<MoreLink to="/leads">Leads</MoreLink>} />
            <StatCard icon={IndianRupee} color="#16a34a" title="Won value" value={money(d.leads.won_value)}
              footer={<StatRow label="Active clients" value={`${d.clients.active} / ${d.clients.total}`} />} link={<MoreLink to="/clients">Clients</MoreLink>} />
            <StatCard icon={FolderKanban} color="#0891b2" title="Active projects" value={d.projects.active}
              footer={<StatRow label="On hold" value={d.projects.on_hold} />} link={<MoreLink to="/projects">Projects</MoreLink>} />
            <StatCard icon={ListChecks} color="#7c3aed" title="Open tasks" value={d.tasks.open}
              footer={<StatRow label="Overdue" value={d.tasks.overdue} />} link={<MoreLink to="/tasks?scope=all">Tasks</MoreLink>} />
          </div>

          <div className="-mb-2 flex items-center justify-between"><h2 className="text-[17px] font-semibold">Pipeline</h2><MoreLink to="/leads">All leads</MoreLink></div>
          <StageTiles stages={d.leads.by_status} />

          <div className="grid grid-cols-1 gap-4.5 lg:grid-cols-2">
            <Card title="New and won leads by month" icon={TrendingUp} iconColor="#2563eb"><MonthlyLeadsChart data={d.leads.monthly} /></Card>
            <Card title="Value of deals won by month" icon={IndianRupee} iconColor="#16a34a"><WonValueChart data={d.leads.monthly} /></Card>
            <Card title={`Working now (${d.attendance.working})`} icon={Timer} iconColor="#16a34a">
              <PeopleChips people={d.attendance.working_people} empty="Nobody is clocked in." color="#16a34a" />
            </Card>
            <Card title={`On a break (${d.attendance.on_break})`} icon={Coffee} iconColor="#d97706">
              <PeopleChips people={d.attendance.on_break_people} empty="Nobody is on a break." color="#d97706" />
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}

export function HrBoard() {
  const query = useApi('/api/dashboard/hr', undefined, { refetchInterval: 60_000 });
  return (
    <QueryState query={query}>
      {(d) => (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            <StatCard icon={Users} title="Active today" value={d.today.present} unit={`of ${d.employees.active}`}
              footer={<StatRow label="Net working time" value={fmtDuration(d.today.net_seconds)} />} />
            <StatCard icon={Timer} color="#16a34a" title="Working now" value={d.states.working.length} link={<MoreLink to="/attendance/team">Live</MoreLink>} />
            <StatCard icon={Coffee} color="#d97706" title="On a break" value={d.states.on_break.length} />
            <StatCard icon={ClipboardCheck} color="#dc2626" title="Needs review" value={d.review_total} link={<MoreLink to="/attendance/review">Review</MoreLink>} />
            <StatCard icon={Plane} color="#0891b2" title="On leave today" value={d.today.on_leave}
              footer={<StatRow label="Pending requests" value={d.pending_leave.length} />} link={<MoreLink to="/leave/approvals">Approvals</MoreLink>} />
          </div>
          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-2">
            <Card title="Net working hours, last 7 days" icon={Timer} iconColor="#2563eb">
              <DailyHoursChart data={d.trend} />
              <p className="muted mt-2">Recorded time only. Working hours are flexible, so nobody is marked late or absent.</p>
            </Card>
            <Card title="Right now">
              <div className="grid gap-4">
                <div><div className="label">Working ({d.states.working.length})</div><PeopleChips people={d.states.working} empty="Nobody is clocked in." color="#16a34a" /></div>
                <div><div className="label">On a break ({d.states.on_break.length})</div><PeopleChips people={d.states.on_break} empty="Nobody is on a break." color="#d97706" /></div>
              </div>
            </Card>
            <Card title="Sessions needing review" icon={AlertTriangle} iconColor="#dc2626" action={<MoreLink to="/attendance/review" />}>
              {d.review.length ? (
                <ul className="grid gap-2">
                  {d.review.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2.5 rounded-xl bg-soft px-3 py-2.5">
                      <span className="min-w-40 flex-1"><PersonCell person={s.employee} sub={`${fmtDay(s.work_date)} · in at ${fmtTime(s.clock_in_at)}`} /></span>
                      {s.review_reasons.map((r) => <Chip key={r} color="#d97706">{REVIEW_REASONS[r] || r}</Chip>)}
                    </li>
                  ))}
                </ul>
              ) : <Empty icon={BadgeCheck} title="All attendance is in order" />}
            </Card>
            <Card title="Leave requests waiting" icon={Plane} iconColor="#0891b2" action={<MoreLink to="/leave/approvals" />}>
              {d.pending_leave.length ? (
                <ul className="grid gap-2">
                  {d.pending_leave.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-soft px-3 py-2.5">
                      <PersonCell person={r.employee} sub={`${r.leave_type?.name} · ${fmtDate(r.start_date)}${r.end_date !== r.start_date ? ` – ${fmtDate(r.end_date)}` : ''}`} />
                      <b>{r.days}d</b>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">No pending requests.</p>}
            </Card>
            <Card title="On leave this month" icon={CalendarClock} action={<MoreLink to="/leave/calendar">Calendar</MoreLink>}>
              {d.month_leave.length ? (
                <ul className="grid gap-1.5">
                  {d.month_leave.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 px-1 py-1">
                      <span><b>{r.employee?.name}</b> <span className="muted">· {r.leave_type?.name}</span></span>
                      <span className="muted">{fmtDate(r.start_date)}{r.end_date !== r.start_date ? ` – ${fmtDate(r.end_date)}` : ''}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">Nobody has approved leave this month.</p>}
            </Card>
            <Card title="Upcoming holidays" action={<MoreLink to="/leave/holidays" />}>
              {d.holidays.length ? (
                <ul className="grid gap-1.5">
                  {d.holidays.map((h) => <li key={h.id} className="flex justify-between px-1 py-1"><b>{h.name}</b><span className="muted">{fmtDay(h.date)}</span></li>)}
                </ul>
              ) : <p className="muted">No holidays scheduled.</p>}
              <div className="mt-3 border-t border-line-soft pt-3">
                <StatRow label="Employees" value={`${d.employees.active} active · ${d.employees.total} total`} />
                <Link to="/people" className="mt-2 inline-block text-[13px] font-semibold text-gold-ink">Employee directory →</Link>
              </div>
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}

export function SalesBoard() {
  const query = useApi('/api/dashboard/sales', undefined, { refetchInterval: 120_000 });
  return (
    <QueryState query={query}>
      {(d) => (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            <StatCard icon={Target} color="#2563eb" title="Total leads" value={d.total} footer={<StatRow label="New this month" value={d.new_this_month} />} link={<MoreLink to="/leads">Leads</MoreLink>} />
            <StatCard icon={BadgeCheck} color="#7c3aed" title="Qualified" value={d.qualified} footer={<StatRow label="Pipeline value" value={money(d.pipeline_value)} />} />
            <StatCard icon={TrendingUp} color="#16a34a" title="Won / lost" value={`${d.won} / ${d.lost}`}
              footer={<><StatRow label="Conversion (won of closed)" value={d.conversion_rate === null ? '—' : `${d.conversion_rate}%`} />
                <Progress value={d.conversion_rate || 0} color="#16a34a" /></>} />
            <StatCard icon={IndianRupee} color="#16a34a" title="Won value" value={money(d.won_value)} footer={<StatRow label="Won of all leads" value={d.win_rate_all === null ? '—' : `${d.win_rate_all}%`} />} />
            <StatCard icon={CalendarClock} color="#d97706" title="Follow-ups due" value={d.follow_ups_due_count} link={<MoreLink to="/leads/follow-ups">View</MoreLink>} />
          </div>
          <StageTiles stages={d.by_status} />
          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-2">
            <Card title="New and won leads by month" icon={TrendingUp} iconColor="#2563eb"><MonthlyLeadsChart data={d.monthly} /></Card>
            <Card title="Leads by source"><BarList items={d.by_source.map((s) => ({ label: s.source, value: s.count }))} /></Card>
            <Card title="Team performance" icon={Users} className="lg:col-span-2">
              {d.team.length ? (
                <div className="overflow-x-auto">
                  <table className="data-table min-w-[680px]">
                    <thead><tr><th>Sales person</th><th className="text-right">Leads</th><th className="text-right">Open</th><th className="text-right">Won</th><th className="text-right">Lost</th><th className="text-right">Conversion</th><th className="text-right">Pipeline</th><th className="text-right">Won value</th></tr></thead>
                    <tbody>
                      {d.team.map((r) => (
                        <tr key={r.id}>
                          <td><PersonCell person={r.person} /></td>
                          <td className="text-right">{r.total}</td>
                          <td className="text-right">{r.open}</td>
                          <td className="text-right">{r.won}</td>
                          <td className="text-right">{r.lost}</td>
                          <td className="text-right">{r.conversion === null ? '—' : `${r.conversion}%`}</td>
                          <td className="text-right">{money(r.pipeline_value)}</td>
                          <td className="text-right font-semibold">{money(r.won_value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty title="No leads yet" />}
            </Card>
            <Card title="Follow-ups due" icon={CalendarClock} iconColor="#d97706" action={<MoreLink to="/leads/follow-ups" />} className="lg:col-span-2">
              {d.follow_ups_due.length ? (
                <ul className="grid gap-2 md:grid-cols-2">
                  {d.follow_ups_due.map((f) => (
                    <li key={f.id}>
                      <Link to={`/leads?open=${f.lead_id}`} className="flex items-center gap-3 rounded-[14px] bg-soft px-3 py-2.5 hover:bg-track">
                        <span className={cx('min-w-16 text-[12.5px] font-semibold', f.overdue && 'text-danger')}>{f.overdue ? fmtDay(f.due_at) : fmtTime(f.due_at)}</span>
                        <span className="min-w-0 flex-1"><b className="block truncate">{f.summary}</b><span className="muted">{f.lead_name} · {f.assignee?.name || 'Unassigned'}</span></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">No follow-ups due today.</p>}
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}

export function ProjectsBoard() {
  const query = useApi('/api/dashboard/projects', undefined, { refetchInterval: 120_000 });
  return (
    <QueryState query={query}>
      {(d) => (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            <StatCard icon={FolderKanban} color="#2563eb" title="Active projects" value={d.projects.active}
              footer={<><StatRow label="In progress" value={d.projects.in_progress} /><StatRow label="Planning" value={d.projects.planning} /></>} link={<MoreLink to="/projects">Projects</MoreLink>} />
            <StatCard icon={Pause} color="#d97706" title="On hold" value={d.projects.on_hold} footer={<StatRow label="Overdue projects" value={d.projects.overdue} />} />
            <StatCard icon={Briefcase} color="#16a34a" title="Completed projects" value={d.projects.completed} />
            <StatCard icon={ListChecks} color="#7c3aed" title="Open tasks" value={d.tasks.open} footer={<StatRow label="Blocked" value={d.tasks.blocked} />} link={<MoreLink to="/tasks?scope=all">Tasks</MoreLink>} />
            <StatCard icon={AlertTriangle} color="#dc2626" title="Overdue tasks" value={d.tasks.overdue} link={<MoreLink to="/tasks?scope=all&due=overdue">View</MoreLink>} />
            <StatCard icon={ClipboardCheck} color="#7c3aed" title="Awaiting review" value={d.tasks.in_review} link={<MoreLink to="/tasks?scope=all&status=in_review">View</MoreLink>} />
          </div>
          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-2">
            <Card title="Tasks by status">
              <BarList items={Object.entries(TASK_STATUS).map(([k, v]) => ({ label: v.label, value: d.tasks.by_status[k] || 0 }))} />
            </Card>
            <Card title="Waiting for review" action={<MoreLink to="/tasks?scope=all&status=in_review" />}>
              {d.awaiting_review.length ? (
                <ul className="grid gap-2">
                  {d.awaiting_review.map((t) => (
                    <li key={t.id}>
                      <Link to={`/tasks/${t.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5 hover:bg-track">
                        <span className="min-w-0"><b className="block truncate">{t.title}</b><span className="muted">{t.assignee?.name}</span></span>
                        <StatusChip map={TASK_STATUS} value={t.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">Nothing waiting for review.</p>}
            </Card>
            <Card title="Who is working on what" icon={Users} className="lg:col-span-2">
              {d.assignments.length ? (
                <div className="overflow-x-auto">
                  <table className="data-table min-w-[620px]">
                    <thead><tr><th>Person</th><th className="text-right">Open</th><th className="text-right">In progress</th><th className="text-right">In review</th><th className="text-right">Blocked</th><th className="text-right">Overdue</th></tr></thead>
                    <tbody>
                      {d.assignments.map((r) => (
                        <tr key={r.person.id}>
                          <td><PersonCell person={r.person} /></td>
                          <td className="text-right font-semibold">{r.open}</td>
                          <td className="text-right">{r.in_progress}</td>
                          <td className="text-right">{r.in_review}</td>
                          <td className="text-right">{r.blocked}</td>
                          <td className={cx('text-right', r.overdue && 'font-semibold text-danger')}>{r.overdue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty title="No open tasks" />}
            </Card>
            <Card title="Deadlines in the next two weeks" className="lg:col-span-2">
              {d.upcoming_deadlines.length ? (
                <ul className="grid gap-3 md:grid-cols-2">
                  {d.upcoming_deadlines.map((p) => (
                    <li key={p.id}>
                      <Link to={`/projects/${p.id}`} className="grid gap-1.5 rounded-[14px] bg-soft px-3.5 py-3 hover:bg-track">
                        <span className="flex justify-between gap-2"><b className="truncate">{p.name}</b><span className={cx('text-[12.5px] font-semibold', p.overdue && 'text-danger')}>{fmtDate(p.deadline)}</span></span>
                        <Progress value={p.progress} />
                        <span className="muted">{p.progress}% · {p.manager?.name || 'No manager'}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">No deadlines coming up.</p>}
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}
