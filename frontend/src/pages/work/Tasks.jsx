import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { TaskForm, WorkTabs } from '../../components/work/forms';
import {
  Button, Card, Chip, Empty, FilterSelect, Modal, PageHead, Pagination, PersonCell, QueryState, SearchBox, Seg, StatusChip, Toolbar, cx,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useDirectory } from '../../components/ui/pickers';
import { useAuth } from '../../lib/auth';
import { PRIORITIES, TASK_STATUS } from '../../lib/constants';
import { fmtDate } from '../../lib/format';
import { useApi, useDebounced } from '../../lib/hooks';

export function TaskTable({ tasks, showAssignee = true, showProject = true }) {
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto">
      <table className="data-table min-w-[820px]">
        <thead>
          <tr>
            <th>Task</th>{showProject && <th>Project</th>}{showAssignee && <th>Assignee</th>}
            <th>Priority</th><th>Due</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="clickable" onClick={() => navigate(`/tasks/${t.id}`)}>
              <td><b className="block">{t.title}</b><span className="muted">{t.task_code}</span></td>
              {showProject && <td>{t.project?.name || <span className="muted">—</span>}</td>}
              {showAssignee && <td><PersonCell person={t.assignee} /></td>}
              <td><StatusChip map={PRIORITIES} value={t.priority} /></td>
              <td className={cx('whitespace-nowrap', t.overdue && 'font-semibold text-danger')}>
                {t.due_date ? fmtDate(t.due_date) : <span className="muted">—</span>}
                {t.overdue && <Chip color="#dc2626" className="ml-2">Overdue</Chip>}
                {t.due_today && <Chip color="#d97706" className="ml-2">Today</Chip>}
              </td>
              <td><StatusChip map={TASK_STATUS} value={t.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Tasks() {
  const { can } = useAuth();
  const toast = useFeedback();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: people = [] } = useDirectory();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') || 'mine';
  const due = params.get('due') || '';
  const status = params.get('status') || '';
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);
  const query = useApi('/api/tasks', { scope, due, status, priority, assignee_id: assignee, q: search, page, page_size: 50 });

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };
  const counts = query.data?.counts || {};

  return (
    <>
      <WorkTabs />
      <PageHead
        title="Tasks"
        subtitle="Work assigned to you and by you. Finished work goes to review before it is marked completed."
        actions={<Button variant="gold" icon={Plus} onClick={() => setCreating(true)}>New task</Button>}
      />
      <Card>
        <Toolbar>
          <Seg value={scope} onChange={(v) => setParam('scope', v)}
            options={[['mine', 'Assigned to me'], ['created', 'Assigned by me'], ['all', can('tasks.view_all') ? 'All tasks' : 'All I can see']]} />
          <Seg value={due} onChange={(v) => setParam('due', v)} options={[['', 'Any due date'], ['overdue', 'Overdue'], ['today', 'Due today'], ['week', 'Next 7 days']]} />
        </Toolbar>
        <Toolbar>
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search tasks" />
          <FilterSelect label="Priority" value={priority} onChange={(v) => { setPriority(v); setPage(1); }}>
            <option value="">Any priority</option>
            {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </FilterSelect>
          {scope !== 'mine' && (
            <FilterSelect label="Assignee" value={assignee} onChange={(v) => { setAssignee(v); setPage(1); }}>
              <option value="">Anyone</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </FilterSelect>
          )}
        </Toolbar>
        <div className="mb-4 flex flex-wrap gap-2">
          {[['', 'All'], ...Object.entries(TASK_STATUS).map(([k, v]) => [k, v.label])].map(([key, label]) => (
            <button key={key || 'all'} type="button" onClick={() => setParam('status', key)}
              className={cx('rounded-full border px-3 py-1.25 text-[12.5px] font-semibold',
                status === key ? 'border-gold bg-gold text-ink' : 'border-line bg-surface text-text-soft hover:bg-soft')}>
              {label} <span className="opacity-70">{key ? counts[key] || 0 : Object.values(counts).reduce((a, b) => a + b, 0)}</span>
            </button>
          ))}
        </div>
        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <TaskTable tasks={data.items} showAssignee={scope !== 'mine'} />
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty icon={ListChecks} title="No tasks here" />}
        </QueryState>
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="New task" size="lg">
        <TaskForm
          onCancel={() => setCreating(false)}
          onDone={(task) => {
            setCreating(false);
            toast.ok(`Task ${task.task_code} created.`);
            queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith('/api/tasks') });
            navigate(`/tasks/${task.id}`);
          }}
        />
      </Modal>
    </>
  );
}
