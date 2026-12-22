/* eslint-disable react-refresh/only-export-components */
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarHeart, ClipboardCheck, Plane } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { LEAVE_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { Button, Chip, Empty, Field, FormActions, Modal, PersonCell, StatusChip, SubTabs, TwoCol } from '../ui';
import { useFeedback } from '../ui/feedback';

export function LeaveTabs() {
  const { can } = useAuth();
  const approver = can('leave.approve', 'leave.view_all');
  // Reporting managers approve their own team's leave even without the HR permission.
  const team = useApi(approver ? null : '/api/leave/requests', { scope: 'team', page_size: 1 }, { staleTime: 60_000 });
  return (
    <SubTabs items={[
      { to: '/leave', label: 'My leave', icon: Plane },
      { to: '/leave/approvals', label: 'Approvals', icon: ClipboardCheck, show: approver || team.data?.total > 0 },
      { to: '/leave/calendar', label: 'Calendar', icon: CalendarDays },
      { to: '/leave/holidays', label: 'Holidays', icon: CalendarHeart },
    ]} />
  );
}

export function LeaveRequestForm({ onDone, onCancel }) {
  const { data: types = [] } = useApi('/api/leave/types');
  const [error, setError] = useState(null);
  const [days, setDays] = useState(null);
  const { register, handleSubmit, formState, watch } = useForm({
    defaultValues: { leave_type_id: '', start_date: '', end_date: '', half_day: false, reason: '' },
  });
  const [start, end, half, typeId] = watch(['start_date', 'end_date', 'half_day', 'leave_type_id']);
  const type = types.find((t) => t.id === typeId);

  useEffect(() => {
    if (!start || !end || end < start) {
      setDays(null);
      return;
    }
    api('/api/leave/preview', { params: { start_date: start, end_date: end, half_day: half && start === end } })
      .then((d) => setDays(d.days))
      .catch(() => setDays(null));
  }, [start, end, half]);

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      onDone(await api('/api/leave/requests', { method: 'POST', body: { ...values, half_day: values.half_day && values.start_date === values.end_date } }));
    } catch (err) {
      setError(err);
    }
  });

  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <Field label="Leave type">
        {(id) => (
          <select id={id} className="input" required {...register('leave_type_id')}>
            <option value="">Pick a type</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_paid ? '' : ' (unpaid)'}</option>)}
          </select>
        )}
      </Field>
      <TwoCol>
        <Field label="From">{(id) => <input id={id} type="date" className="input" required {...register('start_date')} />}</Field>
        <Field label="To">{(id) => <input id={id} type="date" className="input" required min={start} {...register('end_date')} />}</Field>
      </TwoCol>
      {start && start === end && type?.allow_half_day !== false && (
        <label className="flex items-center gap-2 text-[13.5px]">
          <input type="checkbox" className="size-4 accent-gold" {...register('half_day')} /> Half day
        </label>
      )}
      {days !== null && (
        <p className="rounded-xl bg-gold-tint px-3.5 py-2.5 text-[13.5px] text-gold-ink">
          {days === 0 ? 'These dates are weekends or holidays, so no leave is needed.' : <><b>{days}</b> working day{days === 1 ? '' : 's'} (weekends and holidays are not counted).</>}
        </p>
      )}
      <Field label="Reason">{(id) => <textarea id={id} rows={3} className="input" required minLength={3} maxLength={1000} {...register('reason')} />}</Field>
      <FormActions onCancel={onCancel} submitLabel="Submit request" loading={formState.isSubmitting} error={error} />
    </form>
  );
}

export function LeaveList({ items, showEmployee }) {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [deciding, setDeciding] = useState(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => ['/api/leave', '/api/dashboard'].some((p) => String(q.queryKey[0]).startsWith(p)) });

  const decide = async () => {
    setBusy(true);
    try {
      await api(`/api/leave/requests/${deciding.request.id}/decision`, { method: 'POST', body: { decision: deciding.decision, comment: comment || null } });
      toast.ok(deciding.decision === 'approve' ? 'Leave approved.' : 'Leave rejected.');
      setDeciding(null);
      setComment('');
      refresh();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (r) => {
    if (!(await toast.confirm({ title: 'Cancel this leave request?', confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true }))) return;
    try {
      await api(`/api/leave/requests/${r.id}/cancel`, { method: 'POST' });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  if (!items.length) return <Empty icon={Plane} title="No leave requests" />;
  return (
    <>
      <ul className="grid gap-2.5">
        {items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3.5 rounded-[16px] border border-line px-4 py-3">
            {showEmployee && <div className="min-w-44"><PersonCell person={r.employee} /></div>}
            <div className="min-w-56 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Chip color={r.leave_type?.color}>{r.leave_type?.name}</Chip>
                <b>{fmtDate(r.start_date)}{r.end_date !== r.start_date && ` – ${fmtDate(r.end_date)}`}</b>
                <span className="muted">{r.days} day{r.days === 1 ? '' : 's'}{r.half_day ? ' (half)' : ''}</span>
              </div>
              <p className="mt-1 text-text-soft">{r.reason}</p>
              {r.decided_by_person && (
                <p className="muted mt-0.5">
                  {LEAVE_STATUS[r.status].label} by {r.decided_by_person.name} · {fmtDateTime(r.decided_at)}
                  {r.decision_comment && ` — “${r.decision_comment}”`}
                </p>
              )}
            </div>
            <StatusChip map={LEAVE_STATUS} value={r.status} />
            <div className="flex gap-2">
              {r.can_decide && <Button size="sm" variant="danger" onClick={() => setDeciding({ request: r, decision: 'reject' })}>Reject</Button>}
              {r.can_decide && <Button size="sm" variant="gold" onClick={() => setDeciding({ request: r, decision: 'approve' })}>Approve</Button>}
              {r.can_cancel && <Button size="sm" onClick={() => cancel(r)}>Cancel</Button>}
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!deciding} onClose={() => setDeciding(null)} size="sm"
        title={deciding?.decision === 'approve' ? 'Approve leave' : 'Reject leave'}
        subtitle={deciding && `${deciding.request.employee?.name} · ${deciding.request.days} day(s)`}>
        <Field label="Comment" hint={deciding?.decision === 'approve' ? 'optional' : 'tell them why'}>
          {(id) => <textarea id={id} rows={3} className="input" value={comment} onChange={(e) => setComment(e.target.value)} />}
        </Field>
        <div className="mt-5 flex justify-end gap-2.5">
          <Button onClick={() => setDeciding(null)}>Back</Button>
          <Button variant={deciding?.decision === 'approve' ? 'gold' : 'dangerSolid'} loading={busy} onClick={decide}>
            {deciding?.decision === 'approve' ? 'Approve' : 'Reject'}
          </Button>
        </div>
      </Modal>
    </>
  );
}
