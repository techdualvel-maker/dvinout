import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { liveSession } from '../../lib/attendance';
import { REVIEW_REASONS, SESSION_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime, fmtDuration, fmtTime, toLocalInput } from '../../lib/format';
import { useApi, useNow } from '../../lib/hooks';
import { Button, Chip, ErrorNote, Field, InfoGrid, Loading, Modal, PersonCell, StatusChip, Timeline, TwoCol } from '../ui';
import { useFeedback } from '../ui/feedback';

function CorrectionForm({ session, onDone }) {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [clockIn, setClockIn] = useState(toLocalInput(session.clock_in_at));
  const [clockOut, setClockOut] = useState(toLocalInput(session.clock_out_at || session.proposed_clock_out_at));
  const [breaks, setBreaks] = useState(
    session.breaks.map((b) => ({ id: b.id, started_at: toLocalInput(b.started_at), ended_at: toLocalInput(b.ended_at), original: b })),
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const needsClockOut = session.status === 'unresolved';

  const setBreak = (index, field, value) =>
    setBreaks((list) => list.map((b, i) => (i === index ? { ...b, [field]: value } : b)));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const body = { reason };
    if (clockIn !== toLocalInput(session.clock_in_at)) body.clock_in_at = clockIn;
    if (clockOut && clockOut !== toLocalInput(session.clock_out_at)) body.clock_out_at = clockOut;
    body.breaks = breaks
      .filter((b) => !b.original || b.started_at !== toLocalInput(b.original.started_at) || b.ended_at !== toLocalInput(b.original.ended_at))
      .map((b) => ({ id: b.id || null, started_at: b.started_at || null, ended_at: b.ended_at || null }));
    setSaving(true);
    try {
      await api(`/api/attendance/sessions/${session.id}/resolve`, { method: 'POST', body });
      await queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/attendance') || String(q.queryKey[0]).startsWith('/api/dashboard') });
      toast.ok('Attendance updated. The change is in the audit log.');
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3.5 rounded-[18px] border border-gold-line bg-gold-tint/40 p-4">
      <h3 className="text-[14px] font-semibold">Correct this session</h3>
      <TwoCol>
        <Field label="Clock-in">{(id) => <input id={id} type="datetime-local" className="input" value={clockIn} onChange={(e) => setClockIn(e.target.value)} required />}</Field>
        <Field label="Clock-out" hint={session.status === 'open' ? 'leave empty to keep it open' : undefined}>
          {(id) => <input id={id} type="datetime-local" className="input" value={clockOut} onChange={(e) => setClockOut(e.target.value)} required={needsClockOut} />}
        </Field>
      </TwoCol>
      {session.proposed_clock_out_at && (
        <p className="muted -mt-1">The employee says they left at {fmtDateTime(session.proposed_clock_out_at)} (pre-filled above).</p>
      )}
      <div className="grid gap-2">
        <div className="label mb-0">Breaks</div>
        {breaks.map((b, i) => (
          <div key={b.id || `new-${i}`} className="grid grid-cols-[1fr_1fr] gap-2">
            <input type="datetime-local" aria-label="Break start" className="input" value={b.started_at} onChange={(e) => setBreak(i, 'started_at', e.target.value)} required />
            <input type="datetime-local" aria-label="Break end" className="input" value={b.ended_at} onChange={(e) => setBreak(i, 'ended_at', e.target.value)} />
          </div>
        ))}
        <div>
          <Button size="sm" icon={Plus} onClick={() => setBreaks((l) => [...l, { id: null, started_at: '', ended_at: '' }])}>Add a missing break</Button>
        </div>
      </div>
      <Field label="Reason" hint="required, kept in the audit log">
        {(id) => <textarea id={id} rows={2} className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Confirmed with the employee by phone" />}
      </Field>
      <ErrorNote error={error} />
      <div className="flex justify-end">
        <Button type="submit" variant="gold" loading={saving}>{session.review_status === 'pending' ? 'Save and resolve' : 'Save correction'}</Button>
      </div>
    </form>
  );
}

function MarkReviewed({ session, onDone }) {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/api/attendance/sessions/${session.id}/resolve`, { method: 'POST', body: { reason } });
      await queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/attendance') });
      toast.ok('Marked as reviewed.');
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2.5 rounded-[18px] bg-soft p-4">
      <Field label="Nothing to fix? Note why" className="min-w-60 flex-1">
        {(id) => <input id={id} className="input" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Employee confirmed they were working late" />}
      </Field>
      <Button type="submit" loading={saving}>Mark reviewed</Button>
      <ErrorNote error={error} className="basis-full" />
    </form>
  );
}

export default function SessionModal({ sessionId, onClose }) {
  const { can } = useAuth();
  const query = useApi(sessionId ? `/api/attendance/sessions/${sessionId}` : null);
  const [correcting, setCorrecting] = useState(false);
  const now = useNow(1000);
  const s = query.data;
  const live = s ? liveSession(s, now) : null;
  const canCorrect = can('attendance.correct');

  return (
    <Modal
      open={!!sessionId}
      onClose={onClose}
      size="lg"
      title={s ? `Attendance · ${fmtDate(s.work_date)}` : 'Attendance'}
      subtitle={s?.employee && <PersonCell person={s.employee} sub={s.employee.code} />}
    >
      {!s ? <Loading /> : (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <StatusChip map={SESSION_STATUS} value={s.status} />
            {s.review_status === 'pending' && <Chip color="#d97706">Needs review</Chip>}
            {s.review_status === 'resolved' && <Chip color="#2563eb">Reviewed</Chip>}
            {s.corrected && <Chip color="#7c3aed">Corrected</Chip>}
            {s.review_reasons.map((r) => <Chip key={r}>{REVIEW_REASONS[r] || r}</Chip>)}
          </div>
          <InfoGrid items={[
            ['Clock-in', fmtDateTime(s.clock_in_at)],
            ['Clock-out', s.clock_out_at ? fmtDateTime(s.clock_out_at) : s.status === 'open' ? 'Still working' : 'Not recorded'],
            ['Session', fmtDuration(live.total)],
            ['Breaks', `${fmtDuration(live.breaks)} · ${s.breaks.length}`],
            ['Net working time', fmtDuration(live.net)],
            s.review_note && ['Employee note', s.review_note, true],
          ]} />
          <div>
            <div className="label">Breaks</div>
            {s.breaks.length ? (
              <ul className="grid gap-1.5">
                {s.breaks.map((b, i) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-soft px-3.5 py-2.5">
                    <span>Break {i + 1}: {fmtTime(b.started_at)} – {b.ended_at ? fmtTime(b.ended_at) : b.status === 'open' ? 'ongoing' : 'end not recorded'}</span>
                    <span className="flex items-center gap-2">
                      {b.corrected && <Chip color="#7c3aed">Corrected</Chip>}
                      <b>{fmtDuration(b.duration_seconds ?? (b.status === 'open' ? (now - Date.parse(b.started_at)) / 1000 : null))}</b>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No breaks.</p>}
          </div>

          {canCorrect && !correcting && (
            <div className="flex flex-wrap gap-2">
              <Button variant="gold" onClick={() => setCorrecting(true)}>{s.status === 'unresolved' ? 'Enter clock-out time' : 'Correct times'}</Button>
            </div>
          )}
          {canCorrect && correcting && <CorrectionForm session={s} onDone={() => setCorrecting(false)} />}
          {canCorrect && !correcting && s.review_status === 'pending' && s.status !== 'unresolved' && (
            <MarkReviewed session={s} onDone={() => {}} />
          )}

          <div>
            <div className="label">History</div>
            <Timeline items={(s.history || []).map((h) => ({
              id: h.id,
              title: h.summary,
              body: h.reason,
              meta: `${h.actor_name} · ${fmtDateTime(h.created_at)}`,
              color: h.action === 'attendance.corrected' ? '#7c3aed' : '#d97706',
            }))} />
          </div>
          <ErrorNote error={query.error} />
        </div>
      )}
    </Modal>
  );
}
