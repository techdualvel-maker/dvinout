import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Building, History, ListTree, Pencil, Plane, Plus, ShieldCheck, Tags } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, Route, Routes } from 'react-router';
import {
  Button, Card, Chip, Empty, ErrorNote, Field, FilterSelect, FormActions, IconButton, Modal, PageHead, Pagination, QueryState,
  Seg, SubTabs, Toolbar, TwoCol, cx,
} from '../../components/ui';
import { DateRange, rangeFor } from '../../components/ui/DateRange';
import { useFeedback } from '../../components/ui/feedback';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { WEEKDAYS } from '../../lib/constants';
import { fmtDateTime, todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

const invalidate = (queryClient, ...prefixes) =>
  queryClient.invalidateQueries({ predicate: (q) => prefixes.some((p) => String(q.queryKey[0]).startsWith(p)) });

// ---------- company ----------

function CompanySettings() {
  const { reload } = useAuth();
  const toast = useFeedback();
  const query = useApi('/api/settings/company');
  const zones = useApi('/api/settings/timezones', undefined, { staleTime: Infinity });
  const [error, setError] = useState(null);
  const { register, handleSubmit, reset, formState, watch, setValue } = useForm();
  useEffect(() => {
    if (query.data) reset({ ...query.data, weekend_days: query.data.weekend_days });
  }, [query.data, reset]);
  const weekend = watch('weekend_days') || [];

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api('/api/settings/company', {
        method: 'PUT',
        body: {
          company_name: values.company_name, timezone: values.timezone, currency: values.currency,
          weekend_days: values.weekend_days, review_open_session_hours: Number(values.review_open_session_hours),
          review_open_break_hours: Number(values.review_open_break_hours),
        },
      });
      await reload();
      toast.ok('Settings saved.');
    } catch (err) {
      setError(err);
    }
  });

  return (
    <QueryState query={query}>
      {() => (
        <form onSubmit={submit} className="grid gap-4.5">
          <Card title="Company">
            <TwoCol>
              <Field label="Company name">{(id) => <input id={id} className="input" required {...register('company_name')} />}</Field>
              <Field label="Timezone" hint="all times are shown in this zone">
                {(id) => (
                  <select id={id} className="input" {...register('timezone')}>
                    {(zones.data || [query.data.timezone]).map((z) => <option key={z} value={z}>{z}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Currency" hint="3-letter code">{(id) => <input id={id} className="input uppercase" maxLength={3} {...register('currency')} />}</Field>
            </TwoCol>
            <div className="mt-4">
              <div className="label">Weekend days <span className="font-normal text-muted">— not counted as leave days</span></div>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((name, i) => {
                  const on = weekend.includes(i);
                  return (
                    <button key={name} type="button"
                      onClick={() => setValue('weekend_days', on ? weekend.filter((d) => d !== i) : [...weekend, i], { shouldDirty: true })}
                      className={cx('rounded-full border px-3.5 py-1.5 text-[13px] font-semibold', on ? 'border-gold bg-gold text-ink' : 'border-line text-text-soft hover:bg-soft')}>
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>
          <Card title="Attendance review">
            <p className="mb-3.5 text-text-soft">
              Working hours are flexible: nothing ever blocks clocking in or out, or limits breaks. These thresholds only
              <b> flag</b> a session for someone to look at, in case a clock-out or break end was forgotten. Use 0 to turn a check off.
            </p>
            <TwoCol>
              <Field label="Flag sessions open longer than (hours)">{(id) => <input id={id} type="number" min="0" max="168" className="input" {...register('review_open_session_hours')} />}</Field>
              <Field label="Flag breaks open longer than (hours)">{(id) => <input id={id} type="number" min="0" max="72" className="input" {...register('review_open_break_hours')} />}</Field>
            </TwoCol>
          </Card>
          <FormActions submitLabel="Save settings" loading={formState.isSubmitting} error={error} />
        </form>
      )}
    </QueryState>
  );
}

// ---------- roles ----------

function RolePermissions() {
  const { isSuperAdmin } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi('/api/settings/roles');
  const [role, setRole] = useState('admin');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  return (
    <QueryState query={query}>
      {(data) => {
        const current = data.roles.find((r) => r.role === role);
        const selected = new Set(draft ?? current.permissions);
        const groups = [...new Set(data.catalog.map((c) => c.group))];
        const save = async (reset) => {
          setBusy(true);
          try {
            if (reset) await api(`/api/settings/roles/${role}/reset`, { method: 'POST' });
            else await api(`/api/settings/roles/${role}`, { method: 'PUT', body: { permissions: [...selected] } });
            setDraft(null);
            await invalidate(queryClient, '/api/settings/roles');
            toast.ok('Permissions saved. People in this role get them at their next sign-in or within 15 minutes.');
          } catch (err) {
            toast.error(err);
          } finally {
            setBusy(false);
          }
        };
        return (
          <Card>
            <Toolbar>
              <Seg value={role} onChange={(v) => { setRole(v); setDraft(null); }} options={data.roles.map((r) => [r.role, r.label])} />
            </Toolbar>
            {!current.editable && <p className="mb-3 rounded-xl bg-gold-tint px-3.5 py-2.5 text-gold-ink">Super Admin always has every permission.</p>}
            {!isSuperAdmin && <p className="muted mb-3">Only a Super Admin can change permissions.</p>}
            <div className="grid gap-4 md:grid-cols-2">
              {groups.map((g) => (
                <fieldset key={g} className="rounded-[16px] border border-line-soft p-3.5">
                  <legend className="px-1 text-[12.5px] font-semibold text-text-soft">{g}</legend>
                  <div className="grid gap-2">
                    {data.catalog.filter((c) => c.group === g).map((c) => (
                      <label key={c.key} className="flex cursor-pointer items-start gap-2.5 text-[13.5px]">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-gold"
                          checked={selected.has(c.key)}
                          disabled={!current.editable || !isSuperAdmin}
                          onChange={(e) => {
                            const next = new Set(selected);
                            if (e.target.checked) next.add(c.key);
                            else next.delete(c.key);
                            setDraft([...next]);
                          }}
                        />
                        <span>{c.description} {current.defaults.includes(c.key) && <span className="muted">(default)</span>}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
            {current.editable && isSuperAdmin && (
              <div className="mt-4 flex justify-end gap-2.5">
                <Button disabled={busy} onClick={() => save(true)}>Reset to defaults</Button>
                <Button variant="gold" loading={busy} disabled={!draft} onClick={() => save(false)}>Save permissions</Button>
              </div>
            )}
          </Card>
        );
      }}
    </QueryState>
  );
}

// ---------- pipeline ----------

function StageForm({ stage, onDone, onCancel }) {
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: { label: stage?.label || '', color: stage?.color || '#2563eb', kind: stage?.kind || 'open', active: stage?.active ?? true },
  });
  const submit = handleSubmit(async (values) => {
    try {
      await api(stage ? `/api/settings/pipeline/${stage.id}` : '/api/settings/pipeline', { method: stage ? 'PATCH' : 'POST', body: values });
      onDone();
    } catch (err) {
      setError(err);
    }
  });
  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <TwoCol>
        <Field label="Name">{(id) => <input id={id} className="input" required maxLength={40} {...register('label')} />}</Field>
        <Field label="Colour">{(id) => <input id={id} type="color" className="input h-11 p-1" {...register('color')} />}</Field>
      </TwoCol>
      <Field label="Meaning">
        {(id) => (
          <select id={id} className="input" {...register('kind')}>
            <option value="open">Still open</option>
            <option value="won">Won (the lead can become a client)</option>
            <option value="lost">Lost</option>
          </select>
        )}
      </Field>
      <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" className="size-4 accent-gold" {...register('active')} /> In use</label>
      <FormActions onCancel={onCancel} submitLabel="Save" loading={formState.isSubmitting} error={error} />
    </form>
  );
}

function Pipeline() {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi('/api/settings/pipeline');
  const [editing, setEditing] = useState(null);
  const refresh = () => invalidate(queryClient, '/api/settings/pipeline', '/api/leads');
  const move = async (items, index, delta) => {
    const ids = items.map((s) => s.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    try {
      await api('/api/settings/pipeline-order', { method: 'PUT', body: { ids } });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };
  return (
    <Card title="Lead statuses" action={<Button variant="gold" size="sm" icon={Plus} onClick={() => setEditing('new')}>Add status</Button>}>
      <p className="muted mb-3">The order here is the order of the pipeline. Statuses with leads in them cannot be retired.</p>
      <QueryState query={query}>
        {(items) => (
          <ul className="grid gap-2">
            {items.map((s, i) => (
              <li key={s.id} className={cx('flex items-center gap-3 rounded-[14px] bg-soft px-3 py-2.5', !s.active && 'opacity-55')}>
                <span className="size-3.5 rounded-full" style={{ background: s.color }} />
                <b className="flex-1">{s.label}</b>
                {s.kind !== 'open' && <Chip color={s.kind === 'won' ? '#16a34a' : '#dc2626'}>{s.kind === 'won' ? 'Won' : 'Lost'}</Chip>}
                {!s.active && <Chip>Retired</Chip>}
                <span className="muted min-w-16 text-right">{s.lead_count} leads</span>
                <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(items, i, -1)} />
                <IconButton icon={ArrowDown} label="Move down" disabled={i === items.length - 1} onClick={() => move(items, i, 1)} />
                <IconButton icon={Pencil} label="Edit" onClick={() => setEditing(s)} />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add status' : 'Edit status'} size="sm">
        <StageForm stage={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); toast.ok('Saved.'); }} />
      </Modal>
    </Card>
  );
}

// ---------- pick lists ----------

function OptionList({ kind, title, hint }) {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi('/api/settings/options', { kind });
  const [label, setLabel] = useState('');
  const refresh = () => invalidate(queryClient, '/api/settings/options', '/api/leads/meta');
  const add = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings/options', { method: 'POST', body: { kind, label, active: true } });
      setLabel('');
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };
  const toggle = async (o) => {
    try {
      await api(`/api/settings/options/${o.id}`, { method: 'PATCH', body: { kind, label: o.label, active: !o.active } });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };
  return (
    <Card title={title}>
      <p className="muted mb-3">{hint}</p>
      <QueryState query={query}>
        {(items) => (
          <div className="flex flex-wrap gap-2">
            {items.map((o) => (
              <button key={o.id} type="button" onClick={() => toggle(o)} title={o.active ? 'Click to hide' : 'Click to use again'}
                className={cx('rounded-full border px-3 py-1.5 text-[13px] font-medium', o.active ? 'border-line bg-surface' : 'border-dashed border-line text-muted line-through')}>
                {o.label}
              </button>
            ))}
            {!items.length && <span className="muted">None yet.</span>}
          </div>
        )}
      </QueryState>
      <form onSubmit={add} className="mt-4 flex gap-2">
        <input className="input" required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Add an option" />
        <Button type="submit" variant="gold" icon={Plus}>Add</Button>
      </form>
    </Card>
  );
}

// ---------- leave types ----------

function LeaveTypeForm({ type, onDone, onCancel }) {
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: {
      name: type?.name || '', code: type?.code || '', color: type?.color || '#2563eb',
      annual_allowance: type?.annual_allowance ?? '', is_paid: type?.is_paid ?? true,
      allow_half_day: type?.allow_half_day ?? true, active: type?.active ?? true,
    },
  });
  const submit = handleSubmit(async (values) => {
    const body = { ...values, annual_allowance: values.annual_allowance === '' ? null : Number(values.annual_allowance) };
    try {
      await api(type ? `/api/leave/types/${type.id}` : '/api/leave/types', { method: type ? 'PATCH' : 'POST', body });
      onDone();
    } catch (err) {
      setError(err);
    }
  });
  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <TwoCol>
        <Field label="Name">{(id) => <input id={id} className="input" required minLength={2} {...register('name')} />}</Field>
        <Field label="Code">{(id) => <input id={id} className="input uppercase" required maxLength={10} {...register('code')} />}</Field>
        <Field label="Days per year" hint="blank = not tracked">{(id) => <input id={id} type="number" min="0" step="0.5" className="input" {...register('annual_allowance')} />}</Field>
        <Field label="Colour">{(id) => <input id={id} type="color" className="input h-11 p-1" {...register('color')} />}</Field>
      </TwoCol>
      <div className="flex flex-wrap gap-4 text-[13.5px]">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-gold" {...register('is_paid')} /> Paid</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-gold" {...register('allow_half_day')} /> Half days allowed</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-gold" {...register('active')} /> In use</label>
      </div>
      <FormActions onCancel={onCancel} submitLabel="Save" loading={formState.isSubmitting} error={error} />
    </form>
  );
}

function LeaveTypes() {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi('/api/leave/types', { include_inactive: true });
  const [editing, setEditing] = useState(null);
  return (
    <Card title="Leave types and policy" action={<Button variant="gold" size="sm" icon={Plus} onClick={() => setEditing('new')}>Add type</Button>}>
      <p className="muted mb-3">Set how many days of each type people get per calendar year. Leave a type untracked if there is no limit. Requests beyond the balance are refused.</p>
      <QueryState query={query}>
        {(items) => (
          <ul className="grid gap-2">
            {items.map((t) => (
              <li key={t.id} className={cx('flex flex-wrap items-center gap-3 rounded-[14px] bg-soft px-3.5 py-2.5', !t.active && 'opacity-55')}>
                <span className="size-3.5 rounded-full" style={{ background: t.color }} />
                <b>{t.name}</b><span className="muted">{t.code}</span>
                <span className="flex-1" />
                <span>{t.annual_allowance === null ? <span className="muted">No limit</span> : <b>{t.annual_allowance} days / year</b>}</span>
                {!t.is_paid && <Chip>Unpaid</Chip>}
                {!t.active && <Chip>Retired</Chip>}
                <IconButton icon={Pencil} label="Edit" onClick={() => setEditing(t)} />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add leave type' : 'Edit leave type'} size="sm">
        <LeaveTypeForm type={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
          onDone={() => { setEditing(null); invalidate(queryClient, '/api/leave'); toast.ok('Saved.'); }} />
      </Modal>
    </Card>
  );
}

// ---------- audit log ----------

function AuditLog() {
  const [preset, setPreset] = useState('week');
  const [from, setFrom] = useState(todayStr(-6));
  const [to, setTo] = useState(todayStr());
  const [entity, setEntity] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const query = useApi('/api/audit', { ...rangeFor(preset, from, to), entity_type: entity, page, page_size: 50 });
  return (
    <Card>
      <Toolbar>
        <DateRange {...{ preset, setPreset, from, setFrom, to, setTo }} onChange={() => setPage(1)} />
        <FilterSelect label="Record type" value={entity} onChange={(v) => { setEntity(v); setPage(1); }}>
          <option value="">Everything</option>
          {(query.data?.entity_types || []).map((e) => <option key={e} value={e}>{e.replace(/_/g, ' ')}</option>)}
        </FilterSelect>
      </Toolbar>
      <QueryState query={query}>
        {(data) => data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="data-table min-w-[760px]">
                <thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th></tr></thead>
                <tbody>
                  {data.items.map((a) => (
                    <tr key={a.id} className={a.before || a.after || a.reason ? 'clickable' : ''} onClick={() => (a.before || a.after || a.reason) && setOpen(a)}>
                      <td className="whitespace-nowrap">{fmtDateTime(a.created_at)}</td>
                      <td>{a.actor_name}</td>
                      <td>{a.summary}{a.reason && <div className="muted">Reason: {a.reason}</div>}</td>
                      <td><Chip>{a.entity_type.replace(/_/g, ' ')}</Chip></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
          </>
        ) : <Empty icon={History} title="Nothing recorded in this period" />}
      </QueryState>
      <Modal open={!!open} onClose={() => setOpen(null)} title="Change details" subtitle={open && `${open.actor_name} · ${fmtDateTime(open.created_at)}`} size="lg">
        {open && (
          <div className="grid gap-3">
            <p>{open.summary}</p>
            {open.reason && <p className="rounded-xl bg-soft px-3 py-2">Reason: {open.reason}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {[['Before', open.before], ['After', open.after]].map(([label, value]) => (
                <div key={label}>
                  <div className="label">{label}</div>
                  <pre className="max-h-80 overflow-auto rounded-xl bg-soft p-3 text-[12px] whitespace-pre-wrap">{value ? JSON.stringify(value, null, 2) : '—'}</pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

export default function Settings() {
  const { can, isSuperAdmin } = useAuth();
  const tabs = [
    { to: '/settings/company', label: 'Company', icon: Building, show: can('settings.manage') },
    { to: '/settings/roles', label: 'Roles', icon: ShieldCheck, show: isSuperAdmin || can('settings.manage') },
    { to: '/settings/pipeline', label: 'Sales pipeline', icon: ListTree, show: can('settings.manage') },
    { to: '/settings/lists', label: 'Pick lists', icon: Tags, show: can('settings.manage') },
    { to: '/settings/leave', label: 'Leave policy', icon: Plane, show: can('leave.configure') },
    { to: '/settings/audit', label: 'Audit log', icon: History, show: can('audit.view') },
  ];
  const first = tabs.find((t) => t.show);
  return (
    <>
      <SubTabs items={tabs} />
      <PageHead title="Settings" subtitle="Every change made here is recorded in the audit log." />
      <ErrorNote error={!first && 'You do not have access to any settings.'} />
      <Routes>
        <Route index element={first ? <Navigate to={first.to} replace /> : null} />
        {can('settings.manage') && <Route path="company" element={<CompanySettings />} />}
        {(isSuperAdmin || can('settings.manage')) && <Route path="roles" element={<RolePermissions />} />}
        {can('settings.manage') && <Route path="pipeline" element={<Pipeline />} />}
        {can('settings.manage') && (
          <Route path="lists" element={
            <div className="grid gap-4.5 lg:grid-cols-2">
              <OptionList kind="lead_source" title="Lead sources" hint="Where leads come from. Hidden options stay on existing leads." />
              <OptionList kind="service" title="Services" hint="Suggestions for a lead's interested service and a client's services." />
            </div>
          } />
        )}
        {can('leave.configure') && <Route path="leave" element={<LeaveTypes />} />}
        {can('audit.view') && <Route path="audit" element={<AuditLog />} />}
        <Route path="*" element={<Navigate to="/settings" replace />} />
      </Routes>
    </>
  );
}
