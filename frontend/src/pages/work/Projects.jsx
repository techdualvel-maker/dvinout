import { useQueryClient } from '@tanstack/react-query';
import { FolderKanban, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ProjectForm, WorkTabs } from '../../components/work/forms';
import {
  Button, Card, Chip, Empty, FilterSelect, Modal, PageHead, Pagination, Progress, QueryState, SearchBox, StatusChip, Toolbar,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useDirectory } from '../../components/ui/pickers';
import { useAuth } from '../../lib/auth';
import { PRIORITIES, PROJECT_STATUS } from '../../lib/constants';
import { fmtDate } from '../../lib/format';
import { useApi, useDebounced } from '../../lib/hooks';

export default function Projects() {
  const { can } = useAuth();
  const toast = useFeedback();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: people = [] } = useDirectory();
  const clients = useApi('/api/clients/options');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);
  const filter = Object.fromEntries(['status', 'manager_id', 'member_id', 'client_id', 'overdue'].map((k) => [k, params.get(k) || '']));
  const query = useApi('/api/projects', { ...filter, q: search, page, page_size: 25 });
  const set = (key) => (value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  return (
    <>
      <WorkTabs />
      <PageHead
        title="Projects"
        subtitle="Client and internal work. Progress always comes from the project's tasks."
        actions={can('projects.manage') && <Button variant="gold" icon={Plus} onClick={() => setCreating(true)}>New project</Button>}
      />
      <Card>
        <Toolbar>
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search projects" />
          <FilterSelect label="Status" value={filter.status} onChange={set('status')}>
            <option value="">Any status</option>
            {Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </FilterSelect>
          <FilterSelect label="Manager" value={filter.manager_id} onChange={set('manager_id')}>
            <option value="">Any manager</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </FilterSelect>
          <FilterSelect label="Member" value={filter.member_id} onChange={set('member_id')}>
            <option value="">Any member</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </FilterSelect>
          <FilterSelect label="Client" value={filter.client_id} onChange={set('client_id')}>
            <option value="">Any client</option>
            <option value="internal">Internal work</option>
            {(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </FilterSelect>
          <label className="flex items-center gap-2 text-[13px] font-medium">
            <input type="checkbox" className="size-4 accent-gold" checked={!!filter.overdue} onChange={(e) => set('overdue')(e.target.checked ? 'true' : '')} />
            Overdue only
          </label>
        </Toolbar>
        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3.5">
                {data.items.map((p) => (
                  <button key={p.id} type="button" onClick={() => navigate(`/projects/${p.id}`)}
                    className="flex flex-col gap-3 rounded-[18px] border border-line bg-surface p-4.5 text-left hover:border-line-strong">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <b className="block truncate text-[15px]">{p.name}</b>
                        <span className="muted">{p.project_code} · {p.client?.name || 'Internal'}</span>
                      </span>
                      <StatusChip map={PROJECT_STATUS} value={p.status} />
                    </span>
                    <span className="grid gap-1.5">
                      <span className="flex justify-between text-[13px] text-text-soft"><span>{p.task_completed}/{p.task_total} tasks</span><b className="text-text">{p.progress}%</b></span>
                      <Progress value={p.progress} color={PROJECT_STATUS[p.status]?.color} />
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                      <span>{p.manager?.name || 'No manager'}</span>·<span>{p.member_count} members</span>
                      {p.deadline && <span className={p.overdue ? 'font-semibold text-danger' : ''}>· due {fmtDate(p.deadline)}</span>}
                      {p.overdue && <Chip color="#dc2626">Overdue</Chip>}
                      {p.priority !== 'medium' && <StatusChip map={PRIORITIES} value={p.priority} />}
                    </span>
                  </button>
                ))}
              </div>
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty icon={FolderKanban} title="No projects here" />}
        </QueryState>
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="New project" size="lg">
        <ProjectForm
          onCancel={() => setCreating(false)}
          onDone={(project) => {
            setCreating(false);
            toast.ok(`Project ${project.project_code} created.`);
            queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith('/api/projects') });
            navigate(`/projects/${project.id}`);
          }}
        />
      </Modal>
    </>
  );
}
