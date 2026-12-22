import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCircle2, ListChecks, Pencil, Plus, Timer, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ProjectForm, TaskForm } from '../../components/work/forms';
import {
  Avatar, Button, Card, Chip, Empty, InfoGrid, Modal, PageHead, Progress, QueryState, Seg, StatCard, StatusChip, Timeline,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { PersonSelect } from '../../components/ui/pickers';
import { api } from '../../lib/api';
import { PRIORITIES, PROJECT_STATUS, TASK_STATUS } from '../../lib/constants';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { TaskTable } from './Tasks';

export default function ProjectDetail() {
  const { id } = useParams();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi(`/api/projects/${id}`);
  const [taskFilter, setTaskFilter] = useState('open');
  const tasks = useApi('/api/tasks', { project_id: id, include_closed: taskFilter === 'all', page_size: 200 });
  const [editing, setEditing] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [newMember, setNewMember] = useState('');
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => ['/api/projects', '/api/tasks'].some((p) => String(q.queryKey[0]).startsWith(p)) });

  const addMember = async () => {
    try {
      await api(`/api/projects/${id}/members`, { method: 'POST', body: { employee_id: newMember } });
      setNewMember('');
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };
  const removeMember = async (m) => {
    if (!(await toast.confirm({ title: `Remove ${m.name} from the project?`, confirmLabel: 'Remove', danger: true }))) return;
    try {
      await api(`/api/projects/${id}/members/${m.id}`, { method: 'DELETE' });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <QueryState query={query}>
      {(p) => (
        <>
          <Link to="/projects" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-muted hover:text-gold-ink"><ArrowLeft className="size-4" /> Projects</Link>
          <PageHead
            title={p.name}
            subtitle={<>{p.project_code} · {p.client ? <Link className="text-gold-ink underline" to={`/clients/${p.client.id}`}>{p.client.name}</Link> : 'Internal project'}</>}
            actions={<>
              <StatusChip map={PROJECT_STATUS} value={p.status} />
              {p.overdue && <Chip color="#dc2626">Overdue</Chip>}
              {p.can_manage && <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
              {p.can_manage && <Button variant="gold" icon={Plus} onClick={() => setAddingTask(true)}>Add task</Button>}
            </>}
          />
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            <StatCard icon={CheckCircle2} color="#16a34a" title="Progress" value={`${p.progress}%`}
              footer={<Progress value={p.progress} color="#16a34a" />} />
            <StatCard icon={ListChecks} color="#2563eb" title="Open tasks" value={p.task_open} unit={`of ${p.task_total}`} />
            <StatCard icon={AlertTriangle} color="#dc2626" title="Overdue tasks" value={p.overdue_tasks} />
            <StatCard icon={Timer} color="#c9a13b" title="Deadline" value={p.deadline ? fmtDate(p.deadline) : '—'} />
          </div>
          <div className="grid grid-cols-1 items-start gap-4.5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Card title="Tasks" action={<Seg value={taskFilter} onChange={setTaskFilter} options={[['open', 'Open'], ['all', 'All']]} />}>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {Object.entries(p.tasks_by_status).map(([s, n]) => <Chip key={s} color={TASK_STATUS[s]?.color}>{TASK_STATUS[s]?.label} {n}</Chip>)}
              </div>
              <QueryState query={tasks}>
                {(data) => {
                  const items = taskFilter === 'open' ? data.items.filter((t) => !['completed', 'cancelled'].includes(t.status)) : data.items;
                  return items.length ? <TaskTable tasks={items} showProject={false} /> : <Empty title="No tasks yet" />;
                }}
              </QueryState>
            </Card>
            <div className="grid gap-4.5">
              <Card title="Details">
                <InfoGrid items={[
                  ['Project manager', p.manager?.name],
                  ['Priority', <StatusChip key="p" map={PRIORITIES} value={p.priority} />],
                  ['Start', p.start_date && fmtDate(p.start_date)],
                  ['Deadline', p.deadline && fmtDate(p.deadline)],
                  ['Description', p.description && <span className="font-normal whitespace-pre-wrap text-text-soft">{p.description}</span>, true],
                ]} />
              </Card>
              <Card title={`Team (${p.members.length})`}>
                <ul className="grid">
                  {p.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 border-b border-line-soft py-2.5 last:border-0">
                      <Avatar name={m.name} photo={m.photo_url} size="sm" />
                      <span className="min-w-0 flex-1">
                        <b className="block truncate">{m.name}</b>
                        <span className="muted">{m.open_tasks} open task{m.open_tasks === 1 ? '' : 's'}{m.role_label ? ` · ${m.role_label}` : ''}</span>
                      </span>
                      {p.can_manage && <Button size="xs" variant="danger" icon={UserMinus} aria-label={`Remove ${m.name}`} onClick={() => removeMember(m)} />}
                    </li>
                  ))}
                </ul>
                {!p.members.length && <p className="muted">No members yet.</p>}
                {p.can_manage && (
                  <div className="mt-3 flex gap-2">
                    <PersonSelect value={newMember} placeholder="Add a member" filter={(x) => !p.members.some((m) => m.id === x.id)} onChange={(e) => setNewMember(e.target.value)} />
                    <Button variant="gold" disabled={!newMember} onClick={addMember}>Add</Button>
                  </div>
                )}
              </Card>
              <Card title="Activity">
                <Timeline items={p.history.map((h) => ({ id: h.id, title: h.summary, meta: `${h.actor_name} · ${fmtDateTime(h.created_at)}` }))} />
              </Card>
            </div>
          </div>
          <Modal open={editing} onClose={() => setEditing(false)} title="Edit project" size="lg">
            <ProjectForm project={p} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); refresh(); toast.ok('Project saved.'); }} />
          </Modal>
          <Modal open={addingTask} onClose={() => setAddingTask(false)} title={`New task in ${p.name}`} size="lg">
            <TaskForm projectId={p.id} onCancel={() => setAddingTask(false)} onDone={() => { setAddingTask(false); refresh(); toast.ok('Task created.'); }} />
          </Modal>
        </>
      )}
    </QueryState>
  );
}
