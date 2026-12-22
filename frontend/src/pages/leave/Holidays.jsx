import { useQueryClient } from '@tanstack/react-query';
import { CalendarHeart, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { LeaveTabs } from '../../components/leave/LeaveParts';
import { Button, Card, Chip, Empty, Field, FormActions, IconButton, Modal, PageHead, QueryState } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, todayStr } from '../../lib/format';
import { useApi } from '../../lib/hooks';

function HolidayForm({ holiday, onDone, onCancel }) {
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: { date: holiday?.date || '', name: holiday?.name || '', is_optional: holiday?.is_optional || false },
  });
  const submit = handleSubmit(async (values) => {
    try {
      await api(holiday ? `/api/leave/holidays/${holiday.id}` : '/api/leave/holidays', { method: holiday ? 'PATCH' : 'POST', body: values });
      onDone();
    } catch (err) {
      setError(err);
    }
  });
  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <Field label="Date">{(id) => <input id={id} type="date" className="input" required {...register('date')} />}</Field>
      <Field label="Name">{(id) => <input id={id} className="input" required minLength={2} maxLength={80} placeholder="Diwali" {...register('name')} />}</Field>
      <label className="flex items-center gap-2 text-[13.5px]">
        <input type="checkbox" className="size-4 accent-gold" {...register('is_optional')} />
        Optional holiday (still counted as a working day for leave)
      </label>
      <FormActions onCancel={onCancel} submitLabel={holiday ? 'Save' : 'Add holiday'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}

export default function Holidays() {
  const { can } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [year, setYear] = useState(Number(todayStr().slice(0, 4)));
  const [editing, setEditing] = useState(null);
  const query = useApi('/api/leave/holidays', { year });
  const manage = can('leave.configure');
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/leave') });

  const remove = async (h) => {
    if (!(await toast.confirm({ title: `Remove ${h.name}?`, confirmLabel: 'Remove', danger: true }))) return;
    try {
      await api(`/api/leave/holidays/${h.id}`, { method: 'DELETE' });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <LeaveTabs />
      <PageHead
        title={`Holidays ${year}`}
        subtitle="Company holidays are not counted as leave days."
        actions={<>
          <Button size="sm" onClick={() => setYear((y) => y - 1)}>{year - 1}</Button>
          <Button size="sm" onClick={() => setYear((y) => y + 1)}>{year + 1}</Button>
          {manage && <Button variant="gold" icon={Plus} onClick={() => setEditing('new')}>Add holiday</Button>}
        </>}
      />
      <Card>
        <QueryState query={query}>
          {(items) => items.length ? (
            <ul className="grid gap-2">
              {items.map((h) => (
                <li key={h.id} className="flex items-center gap-3.5 rounded-[14px] bg-soft py-2.5 pr-3 pl-3">
                  <span className="min-w-28 rounded-[10px] bg-surface px-2.5 py-2 text-center text-[12.5px] font-semibold">{fmtDate(h.date, { weekday: 'short' })}</span>
                  <b className="flex-1">{h.name}</b>
                  {h.is_optional && <Chip>Optional</Chip>}
                  {h.date < todayStr() && <span className="muted">Past</span>}
                  {manage && <IconButton icon={Pencil} label="Edit" onClick={() => setEditing(h)} />}
                  {manage && <IconButton icon={Trash2} label="Remove" onClick={() => remove(h)} />}
                </li>
              ))}
            </ul>
          ) : <Empty icon={CalendarHeart} title={`No holidays set for ${year}`} />}
        </QueryState>
      </Card>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add holiday' : 'Edit holiday'} size="sm">
        <HolidayForm holiday={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
          onDone={() => { setEditing(null); refresh(); toast.ok('Holiday saved.'); }} />
      </Modal>
    </>
  );
}
