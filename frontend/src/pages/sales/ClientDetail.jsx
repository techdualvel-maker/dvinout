import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router';
import ClientForm from '../../components/sales/ClientForm';
import { StageChip } from '../../components/sales/LeadModal';
import {
  Button, Card, Chip, Empty, InfoGrid, Modal, PageHead, Progress, QueryState, Seg, StatusChip, Timeline,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useStageMap } from '../../components/ui/pickers';
import { api } from '../../lib/api';
import { CLIENT_STATUS, PROJECT_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime, money } from '../../lib/format';
import { useApi } from '../../lib/hooks';

const COLORS = { created: '#c9a13b', note: '#64748b', call: '#16a34a', meeting: '#7c3aed', email: '#2563eb', status_change: '#ea580c', deal: '#16a34a', edited: '#a8a29e' };

export default function ClientDetail() {
  const { id } = useParams();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const stages = useStageMap();
  const query = useApi(`/api/clients/${id}`);
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState('note');
  const form = useForm({ defaultValues: { summary: '', body: '' } });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/clients') });

  const addActivity = form.handleSubmit(async (values) => {
    try {
      await api(`/api/clients/${id}/activities`, { method: 'POST', body: { type, ...values } });
      form.reset();
      refresh();
    } catch (err) {
      toast.error(err);
    }
  });

  return (
    <QueryState query={query}>
      {(c) => (
        <>
          <Link to="/clients" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-muted hover:text-gold-ink"><ArrowLeft className="size-4" /> Clients</Link>
          <PageHead
            title={c.name}
            subtitle={`${c.client_code}${c.contact_person ? ` · ${c.contact_person}` : ''}`}
            actions={<>
              <StatusChip map={CLIENT_STATUS} value={c.status} />
              {c.can_edit && <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
            </>}
          />
          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="grid gap-4.5">
              <Card title="Details">
                <InfoGrid items={[
                  ['Contact person', c.contact_person],
                  ['Account manager', c.account_manager?.name],
                  ['Phone', c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>],
                  ['Email', c.email && <a href={`mailto:${c.email}`}>{c.email}</a>],
                  ['Website', c.website && <a href={c.website.startsWith('http') ? c.website : `https://${c.website}`} target="_blank" rel="noreferrer" className="text-gold-ink underline">{c.website}</a>],
                  ['Client since', fmtDate(c.created_at)],
                  ['Services purchased', c.services.length ? <span className="flex flex-wrap gap-1.5">{c.services.map((s) => <Chip key={s}>{s}</Chip>)}</span> : null, true],
                  ['Address', c.address, true],
                ]} />
              </Card>
              <Card title={`Projects (${c.projects.length})`} action={<Link to={`/projects?client_id=${c.id}`} className="text-[12.5px] font-medium text-muted hover:text-gold-ink">View in projects</Link>}>
                {c.projects.length ? (
                  <ul className="grid gap-2">
                    {c.projects.map((p) => (
                      <li key={p.id}>
                        <Link to={`/projects/${p.id}`} className="grid gap-2 rounded-[14px] bg-soft px-3.5 py-3 hover:bg-track">
                          <span className="flex items-center justify-between gap-2">
                            <b>{p.name}</b>
                            <StatusChip map={PROJECT_STATUS} value={p.status} />
                          </span>
                          <Progress value={p.progress} />
                          <span className="muted">{p.progress}% · {p.task_completed}/{p.task_total} tasks{p.deadline ? ` · due ${fmtDate(p.deadline)}` : ''}{p.manager ? ` · ${p.manager.name}` : ''}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <Empty title="No projects yet" />}
              </Card>
              <Card title="Deals and leads">
                {c.deals.length > 0 && (
                  <ul className="mb-3 grid gap-1.5">
                    {c.deals.map((d) => (
                      <li key={d.lead_id + d.won_at} className="flex justify-between gap-3 rounded-xl bg-ok-tint px-3.5 py-2.5">
                        <span>{d.title} <span className="muted">· won {fmtDate(d.won_at)}</span></span>
                        <b>{money(d.value)}</b>
                      </li>
                    ))}
                  </ul>
                )}
                {c.leads.length ? (
                  <ul className="grid gap-1.5">
                    {c.leads.map((l) => (
                      <li key={l.id}>
                        <Link to={`/leads?open=${l.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-soft">
                          <span><b>{l.name}</b> <span className="muted">{l.lead_code}{l.is_origin ? ' · original lead' : ''}</span></span>
                          <span className="flex items-center gap-2"><StageChip stage={stages[l.status]} /> {money(l.value)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No linked leads.</p>}
              </Card>
            </div>
            <div className="grid gap-4.5">
              {c.can_edit && (
                <Card title="Log communication">
                  <form onSubmit={addActivity} className="grid gap-2.5">
                    <Seg value={type} onChange={setType} options={[['note', 'Note'], ['call', 'Call'], ['meeting', 'Meeting'], ['email', 'Email']]} />
                    <input className="input" required maxLength={200} placeholder="Summary" {...form.register('summary')} />
                    <textarea className="input" rows={2} placeholder="Details (optional)" {...form.register('body')} />
                    <div className="flex justify-end"><Button type="submit" loading={form.formState.isSubmitting}>Add</Button></div>
                  </form>
                </Card>
              )}
              <Card title="Communication and history">
                <Timeline items={c.activities.map((a) => ({
                  id: a.id,
                  title: ['call', 'meeting', 'email'].includes(a.type) ? `${a.type[0].toUpperCase()}${a.type.slice(1)}: ${a.summary}` : a.summary,
                  body: a.body,
                  meta: `${a.actor?.name || 'System'} · ${fmtDateTime(a.created_at)}`,
                  color: COLORS[a.type],
                }))} />
              </Card>
            </div>
          </div>
          <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${c.name}`} size="lg">
            <ClientForm client={c} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); refresh(); toast.ok('Client saved.'); }} />
          </Modal>
        </>
      )}
    </QueryState>
  );
}
