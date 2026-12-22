import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Camera, KeyRound, Pencil, Power, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import EmployeeForm, { CredentialsDialog, useRoleOptions } from '../../components/people/EmployeeForm';
import {
  Avatar, Button, Card, Chip, Empty, Field, InfoGrid, Modal, PageHead, QueryState, StatRow, StatusChip, Timeline,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { EMPLOYMENT_STATUS, EMPLOYMENT_TYPES, PRIORITIES, PROJECT_STATUS, TASK_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime, fmtDuration, fmtRelative } from '../../lib/format';
import { useApi } from '../../lib/hooks';

function Activity({ id }) {
  const query = useApi(`/api/employees/${id}/activity`);
  return (
    <QueryState query={query}>
      {(data) => (
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <div className="label">Changes to this person</div>
            <Timeline items={data.changes.map((h) => ({ id: h.id, title: h.summary, body: h.reason, meta: `${h.actor_name} · ${fmtDateTime(h.created_at)}` }))} />
          </div>
          <div>
            <div className="label">Recent actions by them</div>
            <Timeline items={data.actions.slice(0, 30).map((h) => ({ id: h.id, title: h.summary, meta: fmtDateTime(h.created_at), color: '#64748b' }))} />
          </div>
        </div>
      )}
    </QueryState>
  );
}

export default function EmployeeProfile() {
  const { id } = useParams();
  const { me, can, reload } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const roles = useRoleOptions();
  const query = useApi(`/api/employees/${id}`);
  const [editing, setEditing] = useState(false);
  const [changingRole, setChangingRole] = useState(false);
  const [role, setRole] = useState('');
  const [credentials, setCredentials] = useState(null);
  const isSelf = id === me.id;
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => ['/api/employees', '/api/directory'].some((p) => String(q.queryKey[0]).startsWith(p)) });

  const act = async (fn, message) => {
    try {
      const result = await fn();
      await refresh();
      if (message) toast.ok(message);
      return result;
    } catch (err) {
      toast.error(err);
      return null;
    }
  };
  const uploadPhoto = (file) => {
    const form = new FormData();
    form.append('file', file);
    act(() => api(`/api/employees/${id}/photo`, { method: 'POST', form }), 'Photo updated.').then(() => isSelf && reload());
  };

  return (
    <QueryState query={query}>
      {(e) => {
        const toggleActive = async () => {
          const deactivate = e.is_active;
          const ok = await toast.confirm({
            title: deactivate ? `Deactivate ${e.full_name}?` : `Reactivate ${e.full_name}?`,
            body: deactivate
              ? 'They are signed out everywhere and cannot sign in. Their attendance, tasks, leads and history are kept.'
              : 'They can sign in again with their current password.',
            confirmLabel: deactivate ? 'Deactivate' : 'Reactivate',
            danger: deactivate,
          });
          if (ok) act(() => api(`/api/employees/${id}/status`, { method: 'PATCH', body: { is_active: !deactivate } }), deactivate ? 'Account deactivated.' : 'Account reactivated.');
        };
        const resetPassword = async () => {
          if (!(await toast.confirm({ title: `Reset ${e.full_name}'s password?`, body: 'Their current password stops working and they are signed out.', confirmLabel: 'Reset password' }))) return;
          const result = await act(() => api(`/api/employees/${id}/reset-password`, { method: 'POST' }));
          if (result) setCredentials({ title: 'New password', name: e.full_name, email: result.email, password: result.password });
        };
        const canManage = e.can_manage && !isSelf;
        const att = e.attendance_month;
        return (
          <>
            {can('employees.view', 'employees.manage') && (
              <Link to="/people" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-muted hover:text-gold-ink"><ArrowLeft className="size-4" /> Employees</Link>
            )}
            <div className="flex flex-wrap items-center gap-4.5">
              <div className="relative">
                <Avatar name={e.full_name} photo={e.photo_url} size="lg" />
                {(isSelf || e.can_manage) && (
                  <label className="absolute -right-1 -bottom-1 grid size-7.5 cursor-pointer place-items-center rounded-full border border-line bg-surface text-text-soft hover:text-gold-ink" title="Change photo">
                    <Camera className="size-3.75" />
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(ev) => ev.target.files[0] && uploadPhoto(ev.target.files[0])} />
                  </label>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <PageHead title={e.full_name} subtitle={`${e.employee_code}${e.designation ? ` · ${e.designation}` : ''}${e.department ? ` · ${e.department}` : ''}`} />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Chip color="#c9a13b">{e.role_label}</Chip>
                  <StatusChip map={EMPLOYMENT_STATUS} value={e.employment_status} />
                  {!e.is_active && <Chip color="#dc2626">Account deactivated</Chip>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {e.can_manage && <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
                {canManage && can('users.manage') && <Button icon={ShieldCheck} onClick={() => { setRole(e.role); setChangingRole(true); }}>Role</Button>}
                {canManage && can('users.manage') && <Button icon={KeyRound} onClick={resetPassword}>Reset password</Button>}
                {canManage && <Button variant={e.is_active ? 'danger' : 'default'} icon={Power} onClick={toggleActive}>{e.is_active ? 'Deactivate' : 'Reactivate'}</Button>}
              </div>
            </div>

            <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <div className="grid gap-4.5">
                <Card title="Profile">
                  <InfoGrid items={[
                    ['Work email', e.work_email],
                    ['Phone', e.phone],
                    ['Department', e.department],
                    ['Designation', e.designation],
                    ['Reports to', e.reporting_manager && <Link className="text-gold-ink underline" to={`/people/${e.reporting_manager.id}`}>{e.reporting_manager.name}</Link>],
                    ['Joining date', e.joining_date && fmtDate(e.joining_date)],
                    ['Employment type', EMPLOYMENT_TYPES[e.employment_type]],
                    ['Last sign-in', e.last_login_at ? fmtRelative(e.last_login_at) : 'Never'],
                    ['Emergency contact', e.emergency_contact?.name && `${e.emergency_contact.name}${e.emergency_contact.relation ? ` (${e.emergency_contact.relation})` : ''} · ${e.emergency_contact.phone}`, true],
                  ]} />
                </Card>
                <Card title={`Open tasks (${e.open_tasks.length})`}>
                  {e.open_tasks.length ? (
                    <ul className="grid gap-1.5">
                      {e.open_tasks.map((t) => (
                        <li key={t.id}>
                          <Link to={`/tasks/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-soft">
                            <span className="min-w-0"><b>{t.title}</b> <span className="muted">{t.code}{t.due_date ? ` · due ${fmtDate(t.due_date)}` : ''}</span></span>
                            <span className="flex gap-1.5"><StatusChip map={PRIORITIES} value={t.priority} /><StatusChip map={TASK_STATUS} value={t.status} /></span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty title="No open tasks" />}
                </Card>
              </div>
              <div className="grid gap-4.5">
                <Card title={`Attendance · ${att.month}`}>
                  <div className="grid gap-2">
                    <StatRow label="Days with activity" value={att.days} />
                    <StatRow label="Sessions" value={att.sessions} />
                    <StatRow label="Net working time" value={fmtDuration(att.net_work_seconds)} />
                    <StatRow label="Break time" value={fmtDuration(att.total_break_seconds)} />
                    {att.needs_review > 0 && <StatRow label="Needs review" value={att.needs_review} />}
                  </div>
                  {(isSelf || can('attendance.view_all')) && (
                    <Link to={isSelf ? '/attendance' : `/attendance/records`} className="mt-3 inline-block text-[13px] font-semibold text-gold-ink">See attendance →</Link>
                  )}
                </Card>
                <Card title={`Projects (${e.projects.length})`}>
                  {e.projects.length ? (
                    <ul className="grid gap-1.5">
                      {e.projects.map((p) => (
                        <li key={p.id}>
                          <Link to={`/projects/${p.id}`} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-soft">
                            <span><b>{p.name}</b>{p.is_manager && <span className="muted"> · manager</span>}</span>
                            <StatusChip map={PROJECT_STATUS} value={p.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty title="Not on any project" />}
                </Card>
                {e.reports.length > 0 && (
                  <Card title={`Direct reports (${e.reports.length})`}>
                    <ul className="grid gap-1">
                      {e.reports.map((r) => (
                        <li key={r.id}><Link to={`/people/${r.id}`} className="block rounded-xl px-3 py-2 hover:bg-soft"><b>{r.name}</b> <span className="muted">{r.designation}</span></Link></li>
                      ))}
                    </ul>
                  </Card>
                )}
              </div>
            </div>
            {can('employees.manage', 'audit.view') && <Card title="Activity history"><Activity id={id} /></Card>}

            <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${e.full_name}`} size="lg">
              <EmployeeForm employee={e} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); refresh(); toast.ok('Profile saved.'); }} />
            </Modal>
            <Modal open={changingRole} onClose={() => setChangingRole(false)} title={`Change ${e.full_name}'s role`} size="sm">
              <Field label="Role">
                {(fid) => <select id={fid} className="input" value={role} onChange={(ev) => setRole(ev.target.value)}>{roles.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
              </Field>
              <p className="muted mt-2">The new permissions apply at their next sign-in or within 15 minutes.</p>
              <div className="mt-5 flex justify-end gap-2.5">
                <Button onClick={() => setChangingRole(false)}>Cancel</Button>
                <Button variant="gold" onClick={async () => {
                  await act(() => api(`/api/employees/${id}/role`, { method: 'PATCH', body: { role } }), 'Role changed.');
                  setChangingRole(false);
                }}>Save role</Button>
              </div>
            </Modal>
            <CredentialsDialog credentials={credentials} onClose={() => setCredentials(null)} />
          </>
        );
      }}
    </QueryState>
  );
}
