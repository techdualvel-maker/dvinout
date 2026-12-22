/* eslint-disable react-refresh/only-export-components */
import { zodResolver } from '@hookform/resolvers/zod';
import { FolderKanban, ListChecks } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { PRIORITIES, PROJECT_STATUS } from '../../lib/constants';
import { optionalDate, optionalId, optionalText } from '../../lib/forms';
import { useApi } from '../../lib/hooks';
import { Field, FormActions, SubTabs, TwoCol } from '../ui';
import { ClientSelect, PersonSelect } from '../ui/pickers';

export function WorkTabs() {
  return (
    <SubTabs items={[
      { to: '/tasks', label: 'Tasks', icon: ListChecks, end: false },
      { to: '/projects', label: 'Projects', icon: FolderKanban, end: false },
    ]} />
  );
}

const taskSchema = z
  .object({
    title: z.string().trim().min(2, 'Give the task a title.').max(200),
    description: optionalText(10000),
    project_id: optionalId,
    assignee_id: optionalId,
    priority: z.string(),
    start_date: optionalDate,
    due_date: optionalDate,
    estimated_hours: z.union([z.literal(''), z.coerce.number().min(0)]).transform((v) => (v === '' ? null : v)),
  })
  .refine((v) => !v.start_date || !v.due_date || v.due_date >= v.start_date, { message: 'Due date is before the start date.', path: ['due_date'] });

// Projects this person may put tasks into.
function useTaskProjects() {
  const { data } = useApi('/api/projects', { page_size: 200 });
  return (data?.items || []).filter((p) => !['completed', 'cancelled'].includes(p.status));
}

export function TaskForm({ task, projectId, onDone, onCancel }) {
  const { me, can } = useAuth();
  const projects = useTaskProjects();
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState, watch } = useForm({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      title: task?.title || '', description: task?.description || '', project_id: task?.project_id || projectId || '',
      assignee_id: task?.assignee_id || me.id, priority: task?.priority || 'medium', start_date: task?.start_date || '',
      due_date: task?.due_date || '', estimated_hours: task?.estimated_hours ?? '',
    },
  });
  const selectedProject = projects.find((p) => p.id === watch('project_id'));
  const canAssignOthers = can('tasks.manage') || (selectedProject && selectedProject.manager?.id === me.id) || (task && task.can_manage);

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      onDone(task
        ? await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: values })
        : await api('/api/tasks', { method: 'POST', body: values }));
    } catch (err) {
      setError(err);
    }
  });
  const e = formState.errors;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <Field label="Title *" error={e.title}>{(id) => <input id={id} className="input" {...register('title')} />}</Field>
      <Field label="Description">{(id) => <textarea id={id} rows={4} className="input" {...register('description')} />}</Field>
      <TwoCol>
        <Field label="Project" hint="optional">
          {(id) => (
            <select id={id} className="input" {...register('project_id')}>
              <option value="">No project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Assignee">
          {(id) => canAssignOthers
            ? <PersonSelect id={id} allowEmpty={false} {...register('assignee_id')} />
            : <select id={id} className="input" {...register('assignee_id')}><option value={me.id}>{me.employee?.name} (me)</option></select>}
        </Field>
        <Field label="Priority">
          {(id) => (
            <select id={id} className="input" {...register('priority')}>
              {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
        <Field label="Estimated hours" error={e.estimated_hours}>{(id) => <input id={id} type="number" min="0" step="0.5" className="input" {...register('estimated_hours')} />}</Field>
        <Field label="Start date">{(id) => <input id={id} type="date" className="input" {...register('start_date')} />}</Field>
        <Field label="Due date" error={e.due_date}>{(id) => <input id={id} type="date" className="input" {...register('due_date')} />}</Field>
      </TwoCol>
      {selectedProject && canAssignOthers && <p className="muted">Assigning someone who is not on the project adds them to it.</p>}
      <FormActions onCancel={onCancel} submitLabel={task ? 'Save changes' : 'Create task'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}

const projectSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the project a name.').max(120),
    description: optionalText(5000),
    client_id: optionalId,
    manager_id: optionalId,
    start_date: optionalDate,
    deadline: optionalDate,
    priority: z.string(),
    status: z.string(),
  })
  .refine((v) => !v.start_date || !v.deadline || v.deadline >= v.start_date, { message: 'Deadline is before the start date.', path: ['deadline'] });

export function ProjectForm({ project, onDone, onCancel }) {
  const { me, can } = useAuth();
  const [error, setError] = useState(null);
  const [members, setMembers] = useState([]);
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      name: project?.name || '', description: project?.description || '', client_id: project?.client_id || '',
      manager_id: project?.manager_id || me.id, start_date: project?.start_date || '', deadline: project?.deadline || '',
      priority: project?.priority || 'medium', status: project?.status || 'planning',
    },
  });
  const submit = handleSubmit(async (values) => {
    setError(null);
    const body = { ...values };
    if (project && !can('projects.manage')) delete body.manager_id;
    try {
      onDone(project
        ? await api(`/api/projects/${project.id}`, { method: 'PATCH', body })
        : await api('/api/projects', { method: 'POST', body: { ...body, member_ids: members } }));
    } catch (err) {
      setError(err);
    }
  });
  const e = formState.errors;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <Field label="Project name *" error={e.name}>{(id) => <input id={id} className="input" {...register('name')} />}</Field>
      <Field label="Description">{(id) => <textarea id={id} rows={3} className="input" {...register('description')} />}</Field>
      <TwoCol>
        <Field label="Client">{(id) => <ClientSelect id={id} {...register('client_id')} />}</Field>
        <Field label="Project manager">{(id) => <PersonSelect id={id} allowEmpty={false} disabled={!!project && !can('projects.manage')} {...register('manager_id')} />}</Field>
        <Field label="Start date">{(id) => <input id={id} type="date" className="input" {...register('start_date')} />}</Field>
        <Field label="Target deadline" error={e.deadline}>{(id) => <input id={id} type="date" className="input" {...register('deadline')} />}</Field>
        <Field label="Priority">
          {(id) => (
            <select id={id} className="input" {...register('priority')}>
              {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
        <Field label="Status">
          {(id) => (
            <select id={id} className="input" {...register('status')}>
              {Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
      </TwoCol>
      {!project && (
        <Field label="Team members" hint="hold Ctrl / Cmd to pick several">
          {(id) => (
            <PersonSelect
              id={id}
              multiple
              allowEmpty={false}
              className="h-32 py-1.5"
              value={members}
              onChange={(ev) => setMembers([...ev.target.selectedOptions].map((o) => o.value))}
            />
          )}
        </Field>
      )}
      <FormActions onCancel={onCancel} submitLabel={project ? 'Save changes' : 'Create project'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}
