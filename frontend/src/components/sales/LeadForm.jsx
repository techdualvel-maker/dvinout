import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { PRIORITIES } from '../../lib/constants';
import { optionalEmail, optionalPhone, optionalText } from '../../lib/forms';
import { useDebounced } from '../../lib/hooks';
import { Button, Field, FormActions, TwoCol } from '../ui';
import { PersonSelect, useLeadMeta } from '../ui/pickers';

const schema = z.object({
  name: z.string().trim().min(1, 'Lead name is required.').max(100),
  company: optionalText(100),
  phone: optionalPhone,
  email: optionalEmail,
  source: optionalText(60),
  service: optionalText(100),
  assigned_to: z.string().optional(),
  priority: z.string(),
  value: z.coerce.number({ message: 'Enter a number.' }).min(0, 'Cannot be negative.'),
  status: z.string(),
  next_follow_up_at: z.string().optional(),
  notes: optionalText(5000),
});

// Used for creating a lead and for editing one (`lead` given; status is changed from the stage bar).
export default function LeadForm({ lead, onDone, onCancel }) {
  const { me, can } = useAuth();
  const { data: meta } = useLeadMeta();
  const [error, setError] = useState(null);
  const [duplicateOf, setDuplicateOf] = useState(null);
  const editing = !!lead;
  const { register, handleSubmit, formState, watch } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: lead?.name || '', company: lead?.company || '', phone: lead?.phone || '', email: lead?.email || '',
      source: lead?.source || '', service: lead?.service || '', assigned_to: lead?.assigned_to || me.id,
      priority: lead?.priority || 'medium', value: lead?.value ?? 0, status: lead?.status || 'new',
      next_follow_up_at: '', notes: lead?.notes || '',
    },
  });

  // Warn about likely duplicates while typing, before anyone presses save.
  const phone = useDebounced(watch('phone'), 500);
  const email = useDebounced(watch('email'), 500);
  const [matches, setMatches] = useState([]);
  useEffect(() => {
    if ((!phone || phone.length < 7) && (!email || !email.includes('@'))) {
      setMatches([]);
      return;
    }
    api('/api/leads/duplicates', { params: { phone, email, exclude: lead?.id } })
      .then(setMatches)
      .catch(() => setMatches([]));
  }, [phone, email, lead?.id]);

  const submit = (force) => handleSubmit(async (values) => {
    setError(null);
    const body = { ...values };
    if (!can('leads.assign')) delete body.assigned_to;
    try {
      if (editing) {
        delete body.status;
        delete body.assigned_to;
        delete body.next_follow_up_at;
        onDone(await api(`/api/leads/${lead.id}`, { method: 'PATCH', body }));
      } else {
        body.next_follow_up_at = values.next_follow_up_at || null;
        onDone(await api('/api/leads', { method: 'POST', body: { ...body, force } }));
      }
    } catch (err) {
      if (err.code === 'POSSIBLE_DUPLICATE') setDuplicateOf(err.message);
      else setError(err);
    }
  });

  const e = formState.errors;
  return (
    <form onSubmit={submit(false)} className="grid gap-3.5" noValidate>
      <TwoCol>
        <Field label="Name *" error={e.name}>{(id) => <input id={id} className="input" {...register('name')} />}</Field>
        <Field label="Company" error={e.company}>{(id) => <input id={id} className="input" {...register('company')} />}</Field>
        <Field label="Phone" error={e.phone}>{(id) => <input id={id} className="input" placeholder="+91 9876543210" {...register('phone')} />}</Field>
        <Field label="Email" error={e.email}>{(id) => <input id={id} type="email" className="input" {...register('email')} />}</Field>
      </TwoCol>
      {matches.length > 0 && (
        <div className="flex gap-2.5 rounded-xl border border-[#f3e08a] bg-[#fdf8de] px-3.5 py-2.5 text-[13px] text-[#854d0e]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            Possible duplicate: {matches.map((m) => `${m.name}${m.company ? ` (${m.company})` : ''} · ${m.lead_code}${m.assignee ? ` · ${m.assignee.name}` : ''}`).join('; ')}
          </span>
        </div>
      )}
      <TwoCol>
        <Field label="Lead source">
          {(id) => (
            <select id={id} className="input" {...register('source')}>
              <option value="">Not set</option>
              {(meta?.sources || []).map((s) => <option key={s} value={s}>{s}</option>)}
              {lead?.source && !(meta?.sources || []).includes(lead.source) && <option value={lead.source}>{lead.source}</option>}
            </select>
          )}
        </Field>
        <Field label="Interested service">
          {(id) => (
            <>
              <input id={id} className="input" list="lead-services" placeholder="e.g. Website, SEO" {...register('service')} />
              <datalist id="lead-services">{(meta?.services || []).map((s) => <option key={s} value={s} />)}</datalist>
            </>
          )}
        </Field>
        <Field label="Estimated deal value" error={e.value}>{(id) => <input id={id} type="number" min="0" step="1" className="input" {...register('value')} />}</Field>
        <Field label="Priority">
          {(id) => (
            <select id={id} className="input" {...register('priority')}>
              {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
        {!editing && (
          <Field label="Status">
            {(id) => (
              <select id={id} className="input" {...register('status')}>
                {(meta?.stages || []).filter((s) => s.active).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            )}
          </Field>
        )}
        {!editing && (
          <Field label="Assigned to">
            {(id) => can('leads.assign')
              ? <PersonSelect id={id} allowEmpty={false} {...register('assigned_to')} />
              : <input id={id} className="input" value={me.employee?.name || ''} disabled />}
          </Field>
        )}
        {!editing && (
          <Field label="First follow-up" hint="optional">
            {(id) => <input id={id} type="datetime-local" className="input" {...register('next_follow_up_at')} />}
          </Field>
        )}
      </TwoCol>
      <Field label="Notes" error={e.notes}>
        {(id) => <textarea id={id} rows={3} className="input" placeholder="Requirement, budget, anything worth remembering" {...register('notes')} />}
      </Field>
      {duplicateOf ? (
        <div className="grid gap-3 rounded-xl border border-[#f3e08a] bg-[#fdf8de] px-4 py-3 text-[13.5px] text-[#854d0e]">
          <span>{duplicateOf} Create it anyway?</span>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setDuplicateOf(null)}>Go back</Button>
            <Button variant="gold" loading={formState.isSubmitting} onClick={submit(true)}>Create anyway</Button>
          </div>
        </div>
      ) : (
        <FormActions onCancel={onCancel} submitLabel={editing ? 'Save changes' : 'Create lead'} loading={formState.isSubmitting} error={error} />
      )}
    </form>
  );
}
