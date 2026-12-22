import { BarChart3, CalendarCheck2, Download, FolderKanban, Plane, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { BarList } from '../../components/charts';
import {
  Button, Card, Chip, Empty, FilterSelect, PageHead, PersonCell, Progress, QueryState, Seg, StatCard, StatRow, StatusChip, SubTabs, Toolbar, cx,
} from '../../components/ui';
import { DateRange, rangeFor } from '../../components/ui/DateRange';
import { useFeedback } from '../../components/ui/feedback';
import { DepartmentSelect, PersonSelect, useStageMap } from '../../components/ui/pickers';
import { download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { LEAVE_STATUS, PROJECT_STATUS, SESSION_STATUS } from '../../lib/constants';
import { fmtDate, fmtDay, fmtDuration, fmtTime, money, todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

function useRange(initial = 'month') {
  const [preset, setPreset] = useState(initial);
  const [from, setFrom] = useState(todayStr(-29));
  const [to, setTo] = useState(todayStr());
  return { preset, setPreset, from, setFrom, to, setTo, range: rangeFor(preset, from, to) };
}

function CsvButton({ path, params }) {
  const toast = useFeedback();
  return <Button icon={Download} onClick={() => download(path, { ...params, format: 'csv' }).catch(toast.error)}>Download CSV</Button>;
}

// ---------- attendance ----------

const ATT_KINDS = [
  ['summary', 'Summary by person'], ['daily', 'One day'], ['employee', 'One person'],
  ['active', 'Active now'], ['on_break', 'On break now'], ['review', 'Needs review'], ['corrected', 'Corrected'],
];

function SessionRows({ items }) {
  if (!items.length) return <Empty title="No sessions" />;
  return (
    <div className="overflow-x-auto">
      <table className="data-table min-w-[860px]">
        <thead><tr><th>Employee</th><th>Date</th><th>In</th><th>Out</th><th className="text-right">Session</th><th className="text-right">Breaks</th><th className="text-right">Net</th><th>Status</th></tr></thead>
        <tbody>
          {items.map((s) => (
            <tr key={s.id}>
              <td><PersonCell person={s.employee} sub={s.employee?.code} /></td>
              <td className="whitespace-nowrap">{fmtDay(s.work_date)}</td>
              <td>{fmtTime(s.clock_in_at)}</td>
              <td>{s.clock_out_at ? fmtTime(s.clock_out_at) : <span className="muted">—</span>}</td>
              <td className="text-right tabular-nums">{fmtDuration(s.total_session_seconds)}</td>
              <td className="text-right tabular-nums">{fmtDuration(s.total_break_seconds)} <span className="muted">· {s.break_count}</span></td>
              <td className="text-right font-semibold tabular-nums">{fmtDuration(s.net_work_seconds)}</td>
              <td><span className="flex flex-wrap gap-1.5"><StatusChip map={SESSION_STATUS} value={s.status} />{s.corrected && <Chip color="#7c3aed">Corrected</Chip>}{s.review_status === 'pending' && <Chip color="#d97706">Review</Chip>}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AttendanceReports() {
  const [kind, setKind] = useState('summary');
  const r = useRange();
  const [day, setDay] = useState(todayStr());
  const [department, setDepartment] = useState('');
  const [employee, setEmployee] = useState('');
  const live = ['active', 'on_break', 'review'].includes(kind);
  const [path, params] = {
    summary: ['/api/reports/attendance/summary', { ...r.range, department_id: department }],
    daily: ['/api/reports/attendance/daily', { date: day, department_id: department }],
    employee: [employee ? '/api/reports/attendance/employee' : null, { employee_id: employee, ...r.range }],
  }[kind] || ['/api/reports/attendance/sessions', { kind, ...(kind === 'corrected' ? r.range : {}) }];
  const query = useApi(path, params);

  return (
    <Card>
      <Toolbar>
        <FilterSelect label="Report" value={kind} onChange={setKind}>
          {ATT_KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FilterSelect>
        {(kind === 'summary' || kind === 'employee' || kind === 'corrected') && <DateRange {...r} />}
        {kind === 'daily' && <input type="date" aria-label="Day" className="input input-pill h-10 w-auto" value={day} onChange={(e) => setDay(e.target.value)} />}
        {(kind === 'summary' || kind === 'daily') && (
          <DepartmentSelect className="input-pill h-10 w-auto min-w-40" placeholder="All departments" value={department} onChange={(e) => setDepartment(e.target.value)} />
        )}
        {kind === 'employee' && <PersonSelect className="input-pill h-10 w-auto min-w-48" placeholder="Pick a person" value={employee} onChange={(e) => setEmployee(e.target.value)} />}
        {path && <span className="ml-auto"><CsvButton path={path} params={params} /></span>}
      </Toolbar>
      {live && <p className="muted -mt-1 mb-3">As of now. Durations of open sessions run to the current time.</p>}
      {!path ? <Empty title="Pick a person to see their attendance" /> : (
        <QueryState query={query}>
          {(data) => {
            if (kind === 'summary') {
              return data.items.length ? (
                <div className="overflow-x-auto">
                  <table className="data-table min-w-[860px]">
                    <thead><tr><th>Employee</th><th className="text-right">Days</th><th className="text-right">Sessions</th><th className="text-right">Session time</th><th className="text-right">Breaks</th><th className="text-right">Net working</th><th>Notes</th></tr></thead>
                    <tbody>
                      {data.items.map((i) => (
                        <tr key={i.employee_id}>
                          <td><PersonCell person={i.employee} sub={i.employee?.code} /></td>
                          <td className="text-right">{i.days}</td>
                          <td className="text-right">{i.sessions}</td>
                          <td className="text-right tabular-nums">{fmtDuration(i.total_session_seconds)}</td>
                          <td className="text-right tabular-nums">{fmtDuration(i.total_break_seconds)} <span className="muted">· {i.breaks}</span></td>
                          <td className="text-right font-semibold tabular-nums">{fmtDuration(i.net_work_seconds)}</td>
                          <td><span className="flex flex-wrap gap-1.5">
                            {i.in_progress > 0 && <Chip color="#16a34a">In progress</Chip>}
                            {i.needs_review > 0 && <Chip color="#d97706">{i.needs_review} to review</Chip>}
                            {i.corrected > 0 && <Chip color="#7c3aed">{i.corrected} corrected</Chip>}
                          </span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty title="No attendance in this period" />;
            }
            if (kind === 'employee') {
              return (
                <>
                  <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                    <StatCard icon={CalendarCheck2} title="Days with activity" value={data.items.length} />
                    <StatCard icon={CalendarCheck2} color="#2563eb" title="Net working" value={fmtDuration(data.totals.net_work_seconds)} />
                    <StatCard icon={CalendarCheck2} color="#d97706" title="Breaks" value={fmtDuration(data.totals.total_break_seconds)} unit={`· ${data.totals.breaks}`} />
                  </div>
                  {data.items.length ? (
                    <div className="overflow-x-auto">
                      <table className="data-table min-w-[760px]">
                        <thead><tr><th>Date</th><th>First in</th><th>Last out</th><th className="text-right">Sessions</th><th className="text-right">Breaks</th><th className="text-right">Net working</th><th>Notes</th></tr></thead>
                        <tbody>
                          {data.items.map((i) => (
                            <tr key={i.date}>
                              <td><b>{fmtDay(i.date)}</b></td>
                              <td>{fmtTime(i.first_in)}</td>
                              <td>{i.last_out ? fmtTime(i.last_out) : '—'}</td>
                              <td className="text-right">{i.sessions}</td>
                              <td className="text-right tabular-nums">{fmtDuration(i.total_break_seconds)} <span className="muted">· {i.breaks}</span></td>
                              <td className="text-right font-semibold tabular-nums">{fmtDuration(i.net_work_seconds)}</td>
                              <td className="muted">{i.flags.join(', ')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <Empty title="No attendance in this period" />}
                </>
              );
            }
            return <SessionRows items={data.items} />;
          }}
        </QueryState>
      )}
    </Card>
  );
}

// ---------- leave ----------

function LeaveReports() {
  const r = useRange('year');
  const [status, setStatus] = useState('');
  const { data: types = [] } = useApi('/api/leave/types', { include_inactive: true });
  const [type, setType] = useState('');
  const params = { ...r.range, status, leave_type_id: type };
  const query = useApi('/api/reports/leave', params);
  return (
    <Card>
      <Toolbar>
        <DateRange {...r} presets={[['month', 'This month'], ['year', 'This year'], ['custom', 'Custom']]} />
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="">Any status</option>
          {Object.entries(LEAVE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </FilterSelect>
        <FilterSelect label="Leave type" value={type} onChange={setType}>
          <option value="">Any type</option>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </FilterSelect>
        <span className="ml-auto"><CsvButton path="/api/reports/leave" params={params} /></span>
      </Toolbar>
      <QueryState query={query}>
        {(data) => data.summary.length ? (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[640px]">
              <thead><tr><th>Employee</th><th className="text-right">Approved days</th><th>By type</th><th className="text-right">Pending days</th></tr></thead>
              <tbody>
                {data.summary.map((s) => (
                  <tr key={s.employee?.id}>
                    <td><PersonCell person={s.employee} sub={s.employee?.code} /></td>
                    <td className="text-right font-semibold">{s.approved_days}</td>
                    <td><span className="flex flex-wrap gap-1.5">{Object.entries(s.by_type).map(([k, v]) => <Chip key={k}>{k}: {v}</Chip>)}</span></td>
                    <td className="text-right">{s.pending_days || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty icon={Plane} title="No leave in this period" />}
      </QueryState>
    </Card>
  );
}

// ---------- sales ----------

function SalesReports() {
  const r = useRange();
  const stages = useStageMap();
  const query = useApi('/api/reports/sales', r.range);
  return (
    <>
      <Card>
        <Toolbar>
          <DateRange {...r} />
          <span className="ml-auto"><CsvButton path="/api/reports/sales" params={r.range} /></span>
        </Toolbar>
        <p className="muted -mt-1">Leads created in the period, and deals won in the period.</p>
      </Card>
      <QueryState query={query}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard icon={TrendingUp} color="#2563eb" title="Leads created" value={d.created} />
              <StatCard icon={TrendingUp} color="#16a34a" title="Won / lost (of these)" value={`${d.won} / ${d.lost}`}
                footer={<StatRow label="Conversion" value={d.conversion_rate === null ? '—' : `${d.conversion_rate}%`} />} />
              <StatCard icon={TrendingUp} color="#16a34a" title="Deals won in period" value={d.won_in_range} footer={<StatRow label="Value" value={money(d.won_value_in_range)} />} />
            </div>
            <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-2">
              <Card title="By status"><BarList items={d.by_status.map((s) => ({ label: stages[s.key]?.label || s.label, value: s.count }))} /></Card>
              <Card title="By source"><BarList items={d.by_source.map((s) => ({ label: s.source, value: s.count }))} /></Card>
              <Card title="By sales person" className="lg:col-span-2">
                {d.team.length ? (
                  <div className="overflow-x-auto">
                    <table className="data-table min-w-[620px]">
                      <thead><tr><th>Sales person</th><th className="text-right">Created</th><th className="text-right">Open</th><th className="text-right">Won</th><th className="text-right">Lost</th><th className="text-right">Conversion</th><th className="text-right">Won value</th></tr></thead>
                      <tbody>
                        {d.team.map((t) => (
                          <tr key={t.person.id || t.person.name}>
                            <td><PersonCell person={t.person} /></td>
                            <td className="text-right">{t.created}</td><td className="text-right">{t.open}</td>
                            <td className="text-right">{t.won}</td><td className="text-right">{t.lost}</td>
                            <td className="text-right">{t.conversion === null ? '—' : `${t.conversion}%`}</td>
                            <td className="text-right font-semibold">{money(t.won_value)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <Empty title="No leads in this period" />}
              </Card>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}

// ---------- projects ----------

function ProjectReports() {
  const [view, setView] = useState('projects');
  const query = useApi('/api/reports/projects');
  return (
    <Card>
      <Toolbar>
        <Seg value={view} onChange={setView} options={[['projects', 'Projects'], ['people', 'People']]} />
        <span className="ml-auto"><CsvButton path="/api/reports/projects" /></span>
      </Toolbar>
      <QueryState query={query}>
        {(d) => view === 'projects' ? (
          d.projects.length ? (
            <div className="overflow-x-auto">
              <table className="data-table min-w-[820px]">
                <thead><tr><th>Project</th><th>Manager</th><th>Deadline</th><th>Progress</th><th className="text-right">Overdue tasks</th><th>Status</th></tr></thead>
                <tbody>
                  {d.projects.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b><div className="muted">{p.project_code}</div></td>
                      <td>{p.manager?.name || '—'}</td>
                      <td className={cx(p.overdue && 'font-semibold text-danger')}>{p.deadline ? fmtDate(p.deadline) : '—'}</td>
                      <td className="min-w-40"><Progress value={p.progress} /><span className="muted">{p.progress}% · {p.task_completed}/{p.task_total}</span></td>
                      <td className="text-right">{p.overdue_tasks}</td>
                      <td><StatusChip map={PROJECT_STATUS} value={p.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty icon={FolderKanban} title="No projects yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[560px]">
              <thead><tr><th>Person</th><th className="text-right">Open</th><th className="text-right">In review</th><th className="text-right">Completed</th><th className="text-right">Overdue</th></tr></thead>
              <tbody>
                {d.people.map((p) => (
                  <tr key={p.person.id || p.person.name}>
                    <td><PersonCell person={p.person} /></td>
                    <td className="text-right font-semibold">{p.open}</td>
                    <td className="text-right">{p.in_review}</td>
                    <td className="text-right">{p.completed}</td>
                    <td className={cx('text-right', p.overdue && 'font-semibold text-danger')}>{p.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </Card>
  );
}

export default function Reports() {
  const { can } = useAuth();
  const tabs = [
    { to: '/reports/attendance', label: 'Attendance', icon: CalendarCheck2, show: can('reports.attendance') },
    { to: '/reports/leave', label: 'Leave', icon: Plane, show: can('reports.leave') },
    { to: '/reports/sales', label: 'Sales', icon: TrendingUp, show: can('reports.sales') },
    { to: '/reports/projects', label: 'Projects', icon: FolderKanban, show: can('reports.projects') },
  ];
  const first = tabs.find((t) => t.show);
  return (
    <>
      <SubTabs items={tabs} />
      <PageHead title="Reports" subtitle="Download any report as CSV for Excel or Google Sheets." />
      <Routes>
        <Route index element={<Navigate to={first ? first.to : '/'} replace />} />
        {can('reports.attendance') && <Route path="attendance" element={<AttendanceReports />} />}
        {can('reports.leave') && <Route path="leave" element={<LeaveReports />} />}
        {can('reports.sales') && <Route path="sales" element={<SalesReports />} />}
        {can('reports.projects') && <Route path="projects" element={<ProjectReports />} />}
        <Route path="*" element={<Empty icon={BarChart3} title="Pick a report above" />} />
      </Routes>
    </>
  );
}
