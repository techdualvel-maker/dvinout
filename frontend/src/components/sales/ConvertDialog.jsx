import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { money } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { Field, FormActions, Modal, Seg, TwoCol } from '../ui';
import { PersonSelect } from '../ui/pickers';

// Won lead → client, once. The server refuses a second conversion of the same lead.
export default function ConvertDialog({ lead, onClose, onDone }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('new');
  const [error, setError] = useState(null);
  const clients = useApi(mode === 'existing' ? '/api/clients/options' : null);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: {
      name: lead.company || lead.name, contact_person: lead.name, phone: lead.phone || '', email: lead.email || '',
      address: '', website: '', account_manager_id: lead.assigned_to || '', client_id: '',
    },
  });

  const submit = handleSubmit(async (values) => {
    setError(null);
    const body = mode === 'existing'
      ? { client_id: values.client_id }
      : { ...values, client_id: null, account_manager_id: values.account_manager_id || null };
    try {
      const result = await api(`/api/leads/${lead.id}/convert`, { method: 'POST', body });
      onDone();
      navigate(`/clients/${result.client_id}`);
    } catch (err) {
      setError(err);
    }
  });

  return (
    <Modal open onClose={onClose} title="Convert to client" subtitle={`${lead.name} · deal ${money(lead.value)}`}>
      <form onSubmit={submit} className="grid gap-3.5">
        <Seg value={mode} onChange={setMode} options={[['new', 'New client'], ['existing', 'Existing client']]} />
        {mode === 'new' ? (
          <>
            <TwoCol>
              <Field label="Client / company name">{(id) => <input id={id} className="input" required {...register('name')} />}</Field>
              <Field label="Contact person">{(id) => <input id={id} className="input" {...register('contact_person')} />}</Field>
              <Field label="Phone">{(id) => <input id={id} className="input" {...register('phone')} />}</Field>
              <Field label="Email">{(id) => <input id={id} type="email" className="input" {...register('email')} />}</Field>
              <Field label="Website">{(id) => <input id={id} className="input" placeholder="https://" {...register('website')} />}</Field>
              <Field label="Account manager">
                {(id) => <PersonSelect id={id} disabled={!can('clients.manage')} {...register('account_manager_id')} />}
              </Field>
            </TwoCol>
            <Field label="Address">{(id) => <textarea id={id} rows={2} className="input" {...register('address')} />}</Field>
          </>
        ) : (
          <Field label="Client">
            {(id) => (
              <select id={id} className="input" required {...register('client_id')}>
                <option value="">Pick a client</option>
                {(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.client_code})</option>)}
              </select>
            )}
          </Field>
        )}
        <p className="muted">The won deal{lead.service ? ` (${lead.service})` : ''} is recorded on the client and linked back to this lead.</p>
        <FormActions onCancel={onClose} submitLabel="Convert" loading={formState.isSubmitting} error={error} />
      </form>
    </Modal>
  );
}
