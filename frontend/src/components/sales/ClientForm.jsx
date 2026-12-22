import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { CLIENT_STATUS } from '../../lib/constants';
import { optionalEmail, optionalId, optionalPhone, optionalText } from '../../lib/forms';
import { Field, FormActions, TwoCol } from '../ui';
import { PersonSelect } from '../ui/pickers';

const schema = z.object({
  name: z.string().trim().min(1, 'Client name is required.').max(120),
  contact_person: optionalText(100),
  phone: optionalPhone,
  email: optionalEmail,
  website: optionalText(200),
  address: optionalText(300),
  account_manager_id: optionalId,
  services: z.string().optional(),
  status: z.string(),
});

export default function ClientForm({ client, onDone, onCancel }) {
  const { can } = useAuth();
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: client?.name || '', contact_person: client?.contact_person || '', phone: client?.phone || '',
      email: client?.email || '', website: client?.website || '', address: client?.address || '',
      account_manager_id: client?.account_manager_id || '', services: (client?.services || []).join(', '),
      status: client?.status || 'active',
    },
  });
  const submit = handleSubmit(async (values) => {
    setError(null);
    const body = { ...values, services: (values.services || '').split(',').map((s) => s.trim()).filter(Boolean) };
    if (!can('clients.manage')) delete body.account_manager_id;
    try {
      onDone(client
        ? await api(`/api/clients/${client.id}`, { method: 'PATCH', body })
        : await api('/api/clients', { method: 'POST', body }));
    } catch (err) {
      setError(err);
    }
  });
  const e = formState.errors;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <TwoCol>
        <Field label="Client / company name *" error={e.name}>{(id) => <input id={id} className="input" {...register('name')} />}</Field>
        <Field label="Contact person" error={e.contact_person}>{(id) => <input id={id} className="input" {...register('contact_person')} />}</Field>
        <Field label="Phone" error={e.phone}>{(id) => <input id={id} className="input" {...register('phone')} />}</Field>
        <Field label="Email" error={e.email}>{(id) => <input id={id} type="email" className="input" {...register('email')} />}</Field>
        <Field label="Website" error={e.website}>{(id) => <input id={id} className="input" placeholder="https://" {...register('website')} />}</Field>
        <Field label="Status">
          {(id) => (
            <select id={id} className="input" {...register('status')}>
              {Object.entries(CLIENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
        <Field label="Account manager">{(id) => <PersonSelect id={id} disabled={!can('clients.manage')} {...register('account_manager_id')} />}</Field>
        <Field label="Services purchased" hint="comma separated">{(id) => <input id={id} className="input" placeholder="Website, SEO" {...register('services')} />}</Field>
      </TwoCol>
      <Field label="Address" error={e.address}>{(id) => <textarea id={id} rows={2} className="input" {...register('address')} />}</Field>
      <FormActions onCancel={onCancel} submitLabel={client ? 'Save changes' : 'Create client'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}
