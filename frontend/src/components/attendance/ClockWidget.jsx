import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Coffee, LogIn, LogOut, Play } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '../../lib/api';
import { liveSession, liveToday } from '../../lib/attendance';
import { ATTENDANCE_STATES, REVIEW_REASONS, tint } from '../../lib/constants';
import { fmtDateTime, fmtDuration, fmtTime, toLocalInput } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { Button, Chip, Dot, Field, FormActions, Modal, cx } from '../ui';
import { useFeedback } from '../ui/feedback';

const CURRENT_KEY = ['/api/attendance/current', {}];

function MissedClockOutDialog({ session, onClose, onDone }) {
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({ defaultValues: { left_at: '', note: '' } });
  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      const data = await api(`/api/attendance/sessions/${session.id}/report-missed`, {
        method: 'POST',
        body: { left_at: values.left_at || null, note: values.note || null },
      });
      onDone(data);
    } catch (err) {
      setError(err);
    }
  });
  return (
    <Modal open onClose={onClose} title="I forgot to clock out" size="sm">
      <form onSubmit={submit} className="grid gap-3.5">
        <p className="leading-relaxed text-text-soft">
          Your clock-in at <b>{fmtDateTime(session.clock_in_at)}</b> stays exactly as recorded. No clock-out time is
          filled in for you: HR confirms the real time, and you can clock in again straight away.
        </p>
        <Field label="When did you actually leave?" hint="optional, helps HR">
          {(id) => <input id={id} type="datetime-local" className="input" min={toLocalInput(session.clock_in_at)} {...register('left_at')} />}
        </Field>
        <Field label="Note for HR" hint="optional">
          {(id) => <textarea id={id} rows={2} className="input" maxLength={500} placeholder="Left at 6:30 after the client call" {...register('note')} />}
        </Field>
        <FormActions onCancel={onClose} submitLabel="Send to HR" loading={formState.isSubmitting} error={error} />
      </form>
    </Modal>
  );
}

function Figure({ label, value, accent }) {
  return (
    <div className="min-w-0 rounded-2xl bg-soft px-4 py-3">
      <div className="text-[12px] font-medium text-muted">{label}</div>
      <div className={cx('mt-0.5 font-display text-[20px] font-semibold tabular-nums tracking-[-0.3px]', accent)}>{value}</div>
    </div>
  );
}

// Clock in / break / clock out. Every button calls the server, which decides; the widget never
// assumes a transition happened until the server confirms it.
export default function ClockWidget({ data, compact = false }) {
  const queryClient = useQueryClient();
  const toast = useFeedback();
  const [busy, setBusy] = useState(null);
  const [reporting, setReporting] = useState(null);
  const now = useNow(1000, data.server_time);

  const session = data.session;
  const live = liveSession(session, now);
  const today = liveToday(data.today_sessions, now);
  const state = ATTENDANCE_STATES[data.state];

  const apply = (payload) => {
    queryClient.setQueryData(CURRENT_KEY, payload);
    queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/dashboard') || String(q.queryKey[0]) === '/api/attendance' });
  };

  const act = async (key, path) => {
    setBusy(key);
    try {
      apply(await api(path, { method: 'POST' }));
      return true;
    } catch (err) {
      // Another tab or device got there first: show the real state rather than an error loop.
      queryClient.invalidateQueries({ queryKey: CURRENT_KEY });
      toast.error(err);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const clockOut = async () => {
    if (data.state === 'on_break') {
      const ok = await toast.confirm({
        title: 'You are on a break',
        body: 'End the break now and then clock out? Both are recorded at the current time.',
        confirmLabel: 'End break and clock out',
      });
      if (!ok) return;
      if (!(await act('out', '/api/attendance/breaks/end'))) return;
    }
    await act('out', '/api/attendance/clock-out');
  };

  const flagged = data.needs_attention.filter((s) => s.status === 'open');
  const waiting = data.needs_attention.filter((s) => s.status !== 'open');

  return (
    <div className="grid gap-3">
      {flagged.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#f3e08a] bg-[#fdf8de] px-4 py-3 text-[13.5px] text-[#854d0e]">
          <AlertTriangle className="size-4.5 shrink-0" />
          <span className="min-w-0 flex-1">
            You have been clocked in since <b>{fmtDateTime(s.clock_in_at)}</b>
            {s.state === 'on_break' && ' and your break is still running'}. If you forgot to clock out, tell HR the real time.
          </span>
          <Button size="sm" onClick={() => setReporting(s)}>I forgot to clock out</Button>
        </div>
      ))}
      {waiting.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-soft px-4 py-3 text-[13.5px] text-text-soft">
          <AlertTriangle className="size-4.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            Session from {fmtDateTime(s.clock_in_at)} is waiting for HR to confirm the clock-out time
            {s.review_reasons.length ? ` (${s.review_reasons.map((r) => REVIEW_REASONS[r] || r).join(', ')})` : ''}.
          </span>
        </div>
      ))}

      <div className={cx('grid gap-4 rounded-[20px] border p-5 max-sm:p-4', compact ? 'lg:grid-cols-[1.1fr_1fr]' : 'md:grid-cols-[1.1fr_1fr]')}
        style={{ borderColor: tint(state.color, 0.3), background: tint(state.color, 0.05) }}>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center gap-2.5">
            <Chip color={state.color} className="py-1 text-[12.5px]"><Dot color={state.color} pulse={data.state !== 'off_duty'} /> {state.label}</Chip>
            {session && <span className="muted">since {fmtTime(data.state === 'on_break' ? session.breaks.at(-1)?.started_at : session.clock_in_at)}</span>}
          </div>
          <div>
            <div className="font-display text-[44px] leading-none font-semibold tracking-[-1px] tabular-nums max-sm:text-[38px]">
              {data.state === 'on_break'
                ? fmtDuration(live.currentBreak, { clock: true })
                : fmtDuration(live ? live.net : today.net, { clock: true })}
            </div>
            <div className="muted mt-1.5">
              {data.state === 'on_break' && 'Current break'}
              {data.state === 'working' && `Working time this session · clocked in at ${fmtTime(session.clock_in_at)}`}
              {data.state === 'off_duty' && (today.total ? 'Net working time today' : 'Not clocked in. Clock in whenever you start work.')}
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {data.state === 'off_duty' && (
              <Button variant="gold" size="lg" icon={LogIn} loading={busy === 'in'} onClick={() => act('in', '/api/attendance/clock-in')}>Clock in</Button>
            )}
            {data.state === 'working' && (
              <Button size="lg" icon={Coffee} loading={busy === 'break'} onClick={() => act('break', '/api/attendance/breaks/start')}>Start break</Button>
            )}
            {data.state === 'on_break' && (
              <Button variant="gold" size="lg" icon={Play} loading={busy === 'break'} onClick={() => act('break', '/api/attendance/breaks/end')}>End break</Button>
            )}
            {data.state !== 'off_duty' && (
              <Button size="lg" icon={LogOut} loading={busy === 'out'} onClick={clockOut}>Clock out</Button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 content-start gap-2.5">
          <Figure label="Session" value={fmtDuration(live?.total ?? null)} />
          <Figure label="Breaks this session" value={live ? `${fmtDuration(live.breaks)} · ${live.breakCount}` : '—'} />
          <Figure label="Net today" value={fmtDuration(today.net)} accent="text-gold-ink" />
          <Figure label="Breaks today" value={`${fmtDuration(today.breaks)} · ${today.breakCount}`} />
        </div>
      </div>

      {reporting && (
        <MissedClockOutDialog
          session={reporting}
          onClose={() => setReporting(null)}
          onDone={(payload) => {
            apply(payload);
            setReporting(null);
            toast.ok('Sent to HR. You can clock in again whenever you start work.');
          }}
        />
      )}
    </div>
  );
}
