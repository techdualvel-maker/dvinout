/* eslint-disable react-refresh/only-export-components */
import { zodResolver } from '@hookform/resolvers/zod';
import { Building, Copy, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { EMPLOYMENT_STATUS, EMPLOYMENT_TYPES, ROLES } from '../../lib/constants';
import { optionalDate, optionalId, optionalPhone, optionalText } from '../../lib/forms';
import { Button, Field, FormActions, Modal, SubTabs, TwoCol } from '../ui';
import { DepartmentSelect, PersonSelect } from '../ui/pickers';

export function PeopleTabs() {
  return (
    <SubTabs items={[
      { to: '/people', label: 'Employees', icon: Users },
      { to: '/people/departments', label: 'Departments', icon: Building },
    ]} />
  );
}

export function useRoleOptions() {
  const { isSuperAdmin } = useAuth();
  return ROLES.filter(([key]) => isSuperAdmin || !['super_admin', 'admin'].includes(key));
}

const schema = z.object({
  full_name: z.string().trim().min(2, 'Enter the full name.').max(80),
  work_email: z.string().trim().email('Enter a valid work email.'),
  phone: optionalPhone,
  role: z.string().optional(),
  department_id: optionalId,
  designation: optionalText(80),
  reporting_manager_id: optionalId,
  joining_date: optionalDate,
  employment_type: z.string(),
  employment_status: z.string(),
  ec_name: z.string().optional(),
  ec_relation: z.string().optional(),
  ec_phone: z.string().optional(),
  password: z.string().optional(),
});

export default function EmployeeForm({ employee, onDone, onCancel }) {
  const roles = useRoleOptions();
  const [error, setError] = useState(null);
  const editing = !!employee;
  const ec = employee?.emergency_contact || {};
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      full_name: employee?.full_name || '', work_email: employee?.work_email || '', phone: employee?.phone || '',
      role: 'employee', department_id: employee?.department_id || '', designation: employee?.designation || '',
      reporting_manager_id: employee?.reporting_manager_id || '', joining_date: employee?.joining_date || '',
      employment_type: employee?.employment_type || 'full_time', employment_status: employee?.employment_status || 'active',
      ec_name: ec.name || '', ec_relation: ec.relation || '', ec_phone: ec.phone || '', password: '',
    },
  });

  const submit = handleSubmit(async ({ ec_name, ec_relation, ec_phone, password, role, ...values }) => {
    setError(null);
    const body = {
      ...values,
      emergency_contact: ec_name || ec_phone ? { name: ec_name || '', relation: ec_relation || '', phone: ec_phone || '' } : null,
    };
    try {
      if (editing) onDone(await api(`/api/employees/${employee.id}`, { method: 'PATCH', body }));
      else onDone(await api('/api/employees', { method: 'POST', body: { ...body, role, password: password || null } }));
    } catch (err) {
      setError(err);
    }
  });

  const e = formState.errors;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <TwoCol>
        <Field label="Full name *" error={e.full_name}>{(id) => <input id={id} className="input" {...register('full_name')} />}</Field>
        <Field label="Work email *" hint={editing ? 'also their login' : 'their login'} error={e.work_email}>{(id) => <input id={id} type="email" className="input" {...register('work_email')} />}</Field>
        <Field label="Phone" hint="can also be used to sign in" error={e.phone}>{(id) => <input id={id} className="input" placeholder="+91 9876543210" {...register('phone')} />}</Field>
        {!editing && (
          <Field label="Role">
            {(id) => <select id={id} className="input" {...register('role')}>{roles.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>}
          </Field>
        )}
        <Field label="Department">{(id) => <DepartmentSelect id={id} {...register('department_id')} />}</Field>
        <Field label="Designation" error={e.designation}>{(id) => <input id={id} className="input" placeholder="Senior Designer" {...register('designation')} />}</Field>
        <Field label="Reporting manager">{(id) => <PersonSelect id={id} placeholder="None" filter={(p) => p.id !== employee?.id} {...register('reporting_manager_id')} />}</Field>
        <Field label="Joining date">{(id) => <input id={id} type="date" className="input" {...register('joining_date')} />}</Field>
        <Field label="Employment type">
          {(id) => <select id={id} className="input" {...register('employment_type')}>{Object.entries(EMPLOYMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        </Field>
        <Field label="Employment status">
          {(id) => <select id={id} className="input" {...register('employment_status')}>{Object.entries(EMPLOYMENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>}
        </Field>
      </TwoCol>
      <fieldset className="grid gap-3.5 rounded-[16px] border border-line-soft p-3.5">
        <legend className="px-1 text-[12.5px] font-semibold text-text-soft">Emergency contact (optional)</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input className="input" aria-label="Contact name" placeholder="Name" {...register('ec_name')} />
          <input className="input" aria-label="Relation" placeholder="Relation" {...register('ec_relation')} />
          <input className="input" aria-label="Contact phone" placeholder="Phone" {...register('ec_phone')} />
        </div>
      </fieldset>
      {!editing && (
        <Field label="Password" hint="leave blank to generate one">
          {(id) => <input id={id} className="input" autoComplete="new-password" {...register('password')} />}
        </Field>
      )}
      {!editing && <p className="muted">They sign in with this email or phone and must choose their own password the first time.</p>}
      <FormActions onCancel={onCancel} submitLabel={editing ? 'Save changes' : 'Create employee and login'} loading={formState.isSubmitting} error={error} />
    </form>
  );
}

// The password is shown once, so the admin can hand it over.
export function CredentialsDialog({ credentials, onClose }) {
  const [copied, setCopied] = useState(false);
  if (!credentials) return null;
  return (
    <Modal open onClose={onClose} title={credentials.title || 'Login created'} size="sm">
      <p className="muted">Hand these over now. The password is not shown again.</p>
      <div className="my-4 grid gap-2">
        {[['Name', credentials.name], ['Login', credentials.email], ['Password', credentials.password]].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-3.5 rounded-xl bg-gold-tint px-3.5 py-3">
            <span className="muted">{k}</span>
            <b className={k === 'Password' ? 'font-mono tracking-[1.5px] text-gold-ink' : ''}>{v}</b>
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2.5">
        <Button icon={Copy} onClick={async () => { await navigator.clipboard.writeText(`${credentials.email} / ${credentials.password}`); setCopied(true); }}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button variant="gold" onClick={onClose}>Done</Button>
      </div>
    </Modal>
  );
}
