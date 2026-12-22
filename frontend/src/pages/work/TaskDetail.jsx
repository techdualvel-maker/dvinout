import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Download, Paperclip, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router';
import { TaskForm } from '../../components/work/forms';
import {
  Avatar, Button, Card, Chip, Field, InfoGrid, Modal, PageHead, QueryState, StatusChip, Timeline, cx,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { api, download } from '../../lib/api';
import { PRIORITIES, TASK_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime, fmtRelative } from '../../lib/format';
import { useApi } from '../../lib/hooks';

const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export default function TaskDetail() {
  const { id } = useParams();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi(`/api/tasks/${id}`);
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(null);
  const [busy, setBusy] = useState(null);
  const comment = useForm({ defaultValues: { body: '' } });
  const review = useForm({ defaultValues: { comment: '' } });

  const refresh = () => queryClient.invalidateQueries({
    predicate: (q) => ['/api/tasks', '/api/projects', '/api/dashboard'].some((p) => String(q.queryKey[0]).startsWith(p)),
  });
  const run = async (key, fn, message) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
      if (message) toast.ok(message);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  const setStatus = (status) => run(`status:${status}`, () => api(`/api/tasks/${id}`, { method: 'PATCH', body: { status } }));
  const addComment = comment.handleSubmit((values) => run('comment', async () => {
    await api(`/api/tasks/${id}/comments`, { method: 'POST', body: values });
    comment.reset();
  }));
  const submitReview = review.handleSubmit((values) => run('review', async () => {
    await api(`/api/tasks/${id}/review`, { method: 'POST', body: { decision: reviewing, comment: values.comment || null } });
    setReviewing(null);
    review.reset();
  }, reviewing === 'approve' ? 'Task approved and completed.' : 'Sent back for changes.'));
  const upload = (file) => {
    const form = new FormData();
    form.append('file', file);
    return run('upload', () => api(`/api/tasks/${id}/attachments`, { method: 'POST', form }), 'File attached.');
  };

  return (
    <QueryState query={query}>
      {(t) => (
        <>
          <Link to="/tasks" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-muted hover:text-gold-ink"><ArrowLeft className="size-4" /> Tasks</Link>
          <PageHead
            title={t.title}
            subtitle={<>{t.task_code}{t.project && <> · <Link to={`/projects/${t.project.id}`} className="text-gold-ink underline">{t.project.name}</Link></>}</>}
            actions={<>
              <StatusChip map={TASK_STATUS} value={t.status} />
              {t.can_manage && <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
            </>}
          />

          {t.status === 'in_review' && t.can_manage && (
            <div className="flex flex-wrap items-center gap-3 rounded-[18px] border border-[#ddd0fb] bg-[#f4f0fe] px-4.5 py-3.5">
              <span className="min-w-0 flex-1"><b>Waiting for your review.</b> {t.assignee?.name} marked this ready.</span>
              <Button icon={RotateCcw} onClick={() => setReviewing('changes')}>Request changes</Button>
              <Button variant="gold" icon={Check} onClick={() => setReviewing('approve')}>Approve</Button>
            </div>
          )}

          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <div className="grid gap-4.5">
              <Card title="Description">
                {t.description ? <p className="leading-relaxed whitespace-pre-wrap text-text-soft">{t.description}</p> : <p className="muted">No description.</p>}
              </Card>
              <Card title={`Comments (${t.comments.length})`}>
                <ul className="grid gap-3.5">
                  {t.comments.map((c) => (
                    <li key={c.id} className="flex gap-3">
                      <Avatar name={c.author?.name} photo={c.author?.photo_url} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div><b>{c.author?.name}</b> <span className="muted">· {fmtRelative(c.created_at)}</span></div>
                        <p className="mt-0.5 whitespace-pre-wrap text-text-soft">{c.body}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <form onSubmit={addComment} className="mt-4 grid gap-2">
                  <textarea className="input" rows={2} required placeholder="Write a comment" {...comment.register('body')} />
                  <div className="flex justify-end"><Button type="submit" loading={busy === 'comment'}>Comment</Button></div>
                </form>
              </Card>
              <Card title="History">
                <Timeline items={t.history.map((h) => ({ id: h.id, title: h.summary, body: h.reason, meta: `${h.actor_name} · ${fmtDateTime(h.created_at)}` }))} />
              </Card>
            </div>

            <div className="grid gap-4.5">
              {t.allowed_statuses.length > 0 && (
                <Card title="Status">
                  <div className="flex flex-wrap gap-2">
                    {t.allowed_statuses.map((s) => (
                      <button key={s} type="button" disabled={s === t.status || !!busy} onClick={() => setStatus(s)}
                        className={cx('rounded-full border px-3.5 py-1.75 text-[13px] font-semibold',
                          s === t.status ? 'border-gold bg-gold text-ink' : 'border-line bg-surface text-text-soft hover:bg-soft')}>
                        {TASK_STATUS[s].label}
                      </button>
                    ))}
                  </div>
                  {!t.can_manage && <p className="muted mt-2.5">When you are done, move it to In Review. The task's manager marks it completed.</p>}
                </Card>
              )}
              <Card title="Details">
                <InfoGrid items={[
                  ['Assignee', t.assignee?.name],
                  ['Assigned by', t.assigner?.name],
                  ['Priority', <StatusChip key="p" map={PRIORITIES} value={t.priority} />],
                  ['Due', t.due_date && <span className={cx(t.overdue && 'text-danger')}>{fmtDate(t.due_date)}{t.overdue ? ' · overdue' : ''}</span>],
                  ['Start', t.start_date && fmtDate(t.start_date)],
                  ['Estimated', t.estimated_hours != null && `${t.estimated_hours} h`],
                  ['Actual', t.actual_hours != null && `${t.actual_hours} h`],
                  ['Reviewed', t.reviewer && `${t.reviewer.name} · ${fmtDateTime(t.reviewed_at)}`],
                  ['Completed', t.completed_at && fmtDateTime(t.completed_at)],
                ]} />
                {t.allowed_statuses.length > 0 && (
                  <form
                    className="mt-4 flex items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = new FormData(e.currentTarget).get('actual_hours');
                      run('hours', () => api(`/api/tasks/${id}`, { method: 'PATCH', body: { actual_hours: value === '' ? null : Number(value) } }), 'Hours saved.');
                    }}
                  >
                    <Field label="Hours actually spent" hint="optional; separate from attendance" className="flex-1">
                      {(fid) => <input id={fid} name="actual_hours" type="number" min="0" step="0.25" className="input" defaultValue={t.actual_hours ?? ''} />}
                    </Field>
                    <Button type="submit" loading={busy === 'hours'}>Save</Button>
                  </form>
                )}
              </Card>
              <Card
                title={`Attachments (${t.attachments.length})`}
                action={(t.can_manage || t.allowed_statuses.length > 0) && (
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 text-[12.5px] font-medium text-text-soft hover:bg-soft">
                    <Paperclip className="size-4" /> {busy === 'upload' ? 'Uploading…' : 'Attach'}
                    <input type="file" className="sr-only" onChange={(e) => { if (e.target.files[0]) upload(e.target.files[0]); e.target.value = ''; }} />
                  </label>
                )}
              >
                {t.attachments.length ? (
                  <ul className="grid gap-1.5">
                    {t.attachments.map((a) => (
                      <li key={a.id} className="flex items-center gap-2.5 rounded-xl bg-soft px-3 py-2">
                        <Paperclip className="size-4 shrink-0 text-muted" />
                        <span className="min-w-0 flex-1">
                          <b className="block truncate">{a.filename}</b>
                          <span className="muted">{kb(a.size)} · {a.uploader?.name} · {fmtRelative(a.uploaded_at)}</span>
                        </span>
                        <Button size="xs" icon={Download} onClick={() => download(`/api/tasks/${id}/attachments/${a.id}`, undefined, a.filename).catch(toast.error)} />
                        <Button size="xs" variant="danger" icon={Trash2} aria-label="Remove"
                          onClick={async () => {
                            if (await toast.confirm({ title: `Remove ${a.filename}?`, confirmLabel: 'Remove', danger: true })) {
                              run('del', () => api(`/api/tasks/${id}/attachments/${a.id}`, { method: 'DELETE' }));
                            }
                          }} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No files. Documents, spreadsheets, PDFs and images up to 10 MB.</p>}
              </Card>
              {t.project && <Chip>Project task · {t.project.project_code}</Chip>}
            </div>
          </div>

          <Modal open={editing} onClose={() => setEditing(false)} title="Edit task" size="lg">
            <TaskForm task={t} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); refresh(); toast.ok('Task saved.'); }} />
          </Modal>
          <Modal open={!!reviewing} onClose={() => setReviewing(null)} title={reviewing === 'approve' ? 'Approve task' : 'Request changes'} size="sm">
            <form onSubmit={submitReview} className="grid gap-3.5">
              <Field label="Comment" hint={reviewing === 'approve' ? 'optional' : 'what needs to change'}>
                {(fid) => <textarea id={fid} rows={3} className="input" required={reviewing !== 'approve'} {...review.register('comment')} />}
              </Field>
              <div className="flex justify-end gap-2.5">
                <Button onClick={() => setReviewing(null)}>Cancel</Button>
                <Button type="submit" variant="gold" loading={busy === 'review'}>{reviewing === 'approve' ? 'Approve and complete' : 'Send back'}</Button>
              </div>
            </form>
          </Modal>
        </>
      )}
    </QueryState>
  );
}
