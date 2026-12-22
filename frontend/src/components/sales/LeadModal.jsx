import { useQueryClient } from '@tanstack/react-query';
import { Archive, Check, Handshake, Pencil, Phone, Plus, StickyNote, Users, X } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { PRIORITIES, ink, tint } from '../../lib/constants';
import { fmtDate, fmtDateTime, fmtTime, money } from '../../lib/format';
import { useApi, useNow } from '../../lib/hooks';
import { Avatar, Button, Chip, ErrorNote, IconButton, InfoGrid, Loading, Seg, StatusChip, Timeline, cx } from '../ui';
import { useFeedback } from '../ui/feedback';
import { PersonSelect, useStageMap } from '../ui/pickers';
import ConvertDialog from './ConvertDialog';
import LeadForm from './LeadForm';

const ACTIVITY_COLORS = {
  created: '#c9a13b', status_change: '#2563eb', note: '#64748b', call: '#16a34a', meeting: '#7c3aed',
  assignment: '#ea580c', edited: '#a8a29e', converted: '#16a34a',
};

function Section({ title, action, children }) {
  return (
    <section className="rounded-[18px] border border-line bg-surface px-4.5 py-4">
      <div className="mb-3 flex items-center justify-between gap-2.5">
        <h3 className="text-[14px] font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function StageChip({ stage }) {
  if (!stage) return null;
  return <Chip color={stage.color}>{stage.label}</Chip>;
}

export default function LeadModal({ leadId, onClose }) {
  const { can } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const stages = useStageMap();
  const query = useApi(leadId ? `/api/leads/${leadId}` : null);
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [activityType, setActivityType] = useState('note');
  const [busy, setBusy] = useState(null);
  const note = useForm({ defaultValues: { summary: '', body: '' } });
  const followUp = useForm({ defaultValues: { summary: '', due_at: '' } });
  const lead = query.data;
  const now = useNow(60_000);

  const refresh = () => queryClient.invalidateQueries({
    predicate: (q) => ['/api/leads', '/api/dashboard', '/api/clients'].some((p) => String(q.queryKey[0]).startsWith(p)),
  });

  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  const moveStage = (key) => run(`stage:${key}`, () => api(`/api/leads/${lead.id}`, { method: 'PATCH', body: { status: key } }));

  const addActivity = note.handleSubmit((values) =>
    run('note', async () => {
      await api(`/api/leads/${lead.id}/activities`, { method: 'POST', body: { type: activityType, ...values } });
      note.reset();
    }));

  const addFollowUp = followUp.handleSubmit((values) =>
    run('fu', async () => {
      await api(`/api/leads/${lead.id}/follow-ups`, { method: 'POST', body: values });
      followUp.reset();
    }));

  const archive = async () => {
    if (!(await toast.confirm({ title: `Archive ${lead.name}?`, body: 'It disappears from lists but its history stays in the audit log.', confirmLabel: 'Archive', danger: true }))) return;
    await run('archive', () => api(`/api/leads/${lead.id}`, { method: 'DELETE' }));
    onClose();
  };

  if (!leadId) return null;
  const stage = lead && stages[lead.status];

  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-[rgba(28,26,20,0.36)] px-4 py-6 backdrop-blur-[3px] max-sm:p-0"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" className="flex max-h-[calc(100dvh-48px)] w-full max-w-[1000px] flex-col overflow-hidden rounded-3xl bg-surface shadow-[0_30px_80px_rgba(28,26,20,0.22)] animate-pop-in max-sm:max-h-dvh max-sm:rounded-none">
        {!lead ? (query.isError ? <div className="p-6"><ErrorNote error={query.error} /><Button className="mt-4" onClick={onClose}>Close</Button></div> : <Loading />) : (
          <>
            <div className="flex items-center gap-3.5 px-5.5 pt-5 pb-4 max-sm:px-3.5">
              <Avatar name={lead.name} color={stage?.color} />
              <div className="min-w-0 flex-1">
                <h2 className="text-[21px] font-semibold tracking-[-0.3px] break-words">{lead.name}</h2>
                <p className="muted">{lead.company || 'No company'} · {lead.lead_code} · {lead.assignee?.name || 'Unassigned'}</p>
              </div>
              <StageChip stage={stage} />
              <IconButton icon={X} label="Close" onClick={onClose} />
            </div>

            <section className="mx-5.5 rounded-[18px] bg-soft px-4 pt-3.5 pb-4 max-sm:mx-3.5">
              <h3 className="mb-2.5 text-[13px] font-semibold text-text-soft">Move stage</h3>
              <div className="flex flex-wrap gap-2">
                {Object.values(stages).filter((s) => s.active || s.key === lead.status).map((s) => {
                  const current = s.key === lead.status;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      disabled={current || !!busy}
                      onClick={() => moveStage(s.key)}
                      style={current ? { background: s.color, borderColor: s.color, color: '#fff' } : { color: ink(s.color) }}
                      className={cx('inline-flex items-center gap-1.75 rounded-full border border-transparent bg-surface px-3.5 py-2 text-[13px] font-semibold shadow-[0_1px_2px_rgba(28,26,20,0.05)]',
                        !current && 'hover:border-current')}
                      onMouseEnter={(e) => { if (!current) e.currentTarget.style.background = tint(s.color); }}
                      onMouseLeave={(e) => { if (!current) e.currentTarget.style.background = ''; }}
                    >
                      {current && <Check className="size-3.75" strokeWidth={2.5} />}
                      {s.label}
                    </button>
                  );
                })}
              </div>
              {stage?.kind === 'won' && (
                <div className="mt-3 flex flex-wrap items-center gap-2.5 rounded-xl bg-surface px-3.5 py-2.5">
                  <Handshake className="size-4.5 text-ok" />
                  {lead.client ? (
                    <span>Client: <Link className="font-semibold text-gold-ink underline" to={`/clients/${lead.client.id}`} onClick={onClose}>{lead.client.name} ({lead.client.client_code})</Link></span>
                  ) : (
                    <>
                      <span className="flex-1">Won! Create the client record to start delivery.</span>
                      {lead.can_convert && <Button size="sm" variant="gold" onClick={() => setConverting(true)}>Convert to client</Button>}
                    </>
                  )}
                </div>
              )}
            </section>

            <div className="grid grid-cols-1 items-start gap-4 overflow-y-auto px-5.5 pt-4 pb-6 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] max-sm:px-3.5">
              <div className="grid gap-4">
                <Section title="Lead information" action={!editing && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}>
                  {editing ? (
                    <LeadForm lead={lead} onCancel={() => setEditing(false)} onDone={async () => { await refresh(); setEditing(false); toast.ok('Lead saved.'); }} />
                  ) : (
                    <>
                      <InfoGrid items={[
                        ['Phone', lead.phone && <a className="border-b border-gold-line" href={`tel:${lead.phone}`}>{lead.phone}</a>],
                        ['Email', lead.email && <a className="border-b border-gold-line" href={`mailto:${lead.email}`}>{lead.email}</a>],
                        ['Source', lead.source],
                        ['Interested service', lead.service],
                        ['Estimated value', money(lead.value)],
                        ['Priority', <StatusChip key="p" map={PRIORITIES} value={lead.priority} />],
                        ['Next follow-up', lead.next_follow_up_at && fmtDateTime(lead.next_follow_up_at)],
                        ['Created', `${fmtDateTime(lead.created_at)}${lead.creator ? ` by ${lead.creator.name}` : ''}`],
                        ['Notes', lead.notes && <span className="block rounded-xl bg-soft px-3 py-2 font-normal whitespace-pre-wrap text-text-soft">{lead.notes}</span>, true],
                      ]} />
                      {lead.duplicates.length > 0 && (
                        <p className="mt-3 rounded-xl bg-[#fdf8de] px-3 py-2 text-[13px] text-[#854d0e]">
                          Possible duplicates: {lead.duplicates.map((d) => `${d.name} (${d.lead_code})`).join(', ')}
                        </p>
                      )}
                    </>
                  )}
                </Section>

                {lead.can_assign && (
                  <Section title="Assigned to">
                    <div className="flex items-center gap-2">
                      <Users className="size-4.5 shrink-0 text-muted" />
                      <PersonSelect
                        allowEmpty={false}
                        value={lead.assigned_to || ''}
                        disabled={!!busy}
                        onChange={(e) => run('assign', () => api(`/api/leads/${lead.id}/assign`, { method: 'POST', body: { assigned_to: e.target.value } }))}
                      />
                    </div>
                  </Section>
                )}

                <Section title="Follow-ups">
                  {lead.follow_ups.length ? (
                    <ul className="grid gap-2">
                      {lead.follow_ups.map((f) => (
                        <li key={f.id} className={cx('flex items-center gap-3 rounded-xl bg-soft px-3 py-2.5', f.done && 'opacity-55')}>
                          <input
                            type="checkbox"
                            className="size-4.25 shrink-0 accent-gold"
                            checked={f.done}
                            aria-label="Done"
                            onChange={(e) => run(`fu:${f.id}`, () => api(`/api/leads/follow-ups/${f.id}`, { method: 'PATCH', body: { done: e.target.checked } }))}
                          />
                          <span className="min-w-0 flex-1">
                            <b className={cx('block', f.done && 'line-through')}>{f.summary}</b>
                            <span className={cx('muted', !f.done && Date.parse(f.due_at) < now && 'font-semibold text-danger')}>
                              {fmtDate(f.due_at)} · {fmtTime(f.due_at)}{f.actor ? ` · ${f.actor.name}` : ''}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="muted">No follow-ups yet.</p>}
                  <form onSubmit={addFollowUp} className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_auto]">
                    <input className="input" placeholder="Call back about the quote" required {...followUp.register('summary')} />
                    <input className="input" type="datetime-local" required aria-label="Due" {...followUp.register('due_at')} />
                    <Button type="submit" variant="gold" icon={Plus} loading={busy === 'fu'} className="sm:col-span-2">Add follow-up</Button>
                  </form>
                </Section>
              </div>

              <div className="grid gap-4">
                <Section title="Log activity">
                  <form onSubmit={addActivity} className="grid gap-2.5">
                    <Seg value={activityType} onChange={setActivityType} options={[['note', 'Note'], ['call', 'Call'], ['meeting', 'Meeting']]} />
                    <input className="input" required maxLength={200} placeholder={activityType === 'note' ? 'Requirement, next step' : `${activityType === 'call' ? 'Call' : 'Meeting'} summary`} {...note.register('summary')} />
                    <textarea className="input" rows={2} placeholder="Details (optional)" {...note.register('body')} />
                    <div className="flex justify-end">
                      <Button type="submit" icon={activityType === 'call' ? Phone : StickyNote} loading={busy === 'note'}>Add {activityType}</Button>
                    </div>
                  </form>
                </Section>
                <Section title="History">
                  <Timeline items={lead.activities.map((a) => ({
                    id: a.id,
                    title: a.type === 'call' || a.type === 'meeting' ? `${a.type === 'call' ? 'Call' : 'Meeting'}: ${a.summary}` : a.summary,
                    body: a.body,
                    meta: `${a.actor?.name || 'System'} · ${fmtDateTime(a.created_at)}`,
                    color: ACTIVITY_COLORS[a.type],
                  }))} />
                </Section>
                {can('leads.delete') && (
                  <div className="flex justify-end">
                    <Button variant="danger" size="sm" icon={Archive} onClick={archive}>Archive lead</Button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      {converting && lead && <ConvertDialog lead={lead} onClose={() => setConverting(false)} onDone={() => { refresh(); setConverting(false); onClose(); }} />}
    </div>
  );
}
