import { useQueryClient } from '@tanstack/react-query';
import { Building, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { PeopleTabs } from '../../components/people/EmployeeForm';
import { Button, Card, Empty, Field, FormActions, IconButton, Modal, PageHead, QueryState } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { PersonSelect } from '../../components/ui/pickers';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useApi } from '../../lib/hooks';

function DepartmentForm({ department, onDone, onCancel }) {
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: { name: department?.name || '', description: department?.description || '', head_id: department?.head_id || '' },
  });
  const submit = handleSubmit(async (values) => {
    try {
      await api(department ? `/api/departments/${department.id}` : '/api/departments', {
        method: department ? 'PATCH' : 'POST', body: { ...values, head_id: values.head_id || null },
      });
      onDone();
    } catch (err) {
      setError(err);
    }
  });
  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <Field label="Name">{(id) => <input id={id} className="input" required maxLength={60} {...register('name')} />}</Field>
      <Field label="Head of department" hint="optional">{(id) => <PersonSelect id={id} placeholder="None" {...register('head_id')} />}</Field>
      <Field label="Description" hint="optional">{(id) => <textarea id={id} rows={2} className="input" maxLength={300} {...register('description')} />}</Field>
      <FormActions onCancel={onCancel} submitLabel={department ? 'Save' : 'Add department'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}

export default function Departments() {
  const { can } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const query = useApi('/api/departments');
  const [editing, setEditing] = useState(null);
  const manage = can('employees.manage');
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => ['/api/departments', '/api/employees', '/api/directory'].some((p) => String(q.queryKey[0]).startsWith(p)) });

  const remove = async (d) => {
    if (!(await toast.confirm({ title: `Delete ${d.name}?`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api(`/api/departments/${d.id}`, { method: 'DELETE' });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <PeopleTabs />
      <PageHead
        title="Departments"
        subtitle="Departments group people for filtering and reports."
        actions={manage && <Button variant="gold" icon={Plus} onClick={() => setEditing('new')}>Add department</Button>}
      />
      <Card>
        <QueryState query={query}>
          {(items) => items.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Department</th><th>Head</th><th className="text-right">People</th>{manage && <th />}</tr></thead>
                <tbody>
                  {items.map((d) => (
                    <tr key={d.id}>
                      <td><b>{d.name}</b>{d.description && <div className="muted">{d.description}</div>}</td>
                      <td>{d.head?.name || <span className="muted">—</span>}</td>
                      <td className="text-right">{d.members}</td>
                      {manage && (
                        <td className="text-right whitespace-nowrap">
                          <span className="inline-flex gap-1.5">
                            <IconButton icon={Pencil} label="Edit" onClick={() => setEditing(d)} />
                            <IconButton icon={Trash2} label="Delete" onClick={() => remove(d)} />
                          </span>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty icon={Building} title="No departments yet" />}
        </QueryState>
      </Card>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add department' : 'Edit department'} size="sm">
        <DepartmentForm department={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
          onDone={() => { setEditing(null); refresh(); toast.ok('Department saved.'); }} />
      </Modal>
    </>
  );
}
