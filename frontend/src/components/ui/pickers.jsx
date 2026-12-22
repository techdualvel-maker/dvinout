/* eslint-disable react-refresh/only-export-components */
import { forwardRef } from 'react';
import { useApi } from '../../lib/hooks';
import { cx } from './index';

// Everyone signed in can read the directory; it feeds every "assign to" picker.
export function useDirectory(includeInactive = false) {
  return useApi('/api/directory', includeInactive ? { include_inactive: true } : undefined, { staleTime: 60_000 });
}

export function usePeopleById() {
  const { data = [] } = useDirectory(true);
  return Object.fromEntries(data.map((p) => [p.id, p]));
}

export const PersonSelect = forwardRef(function PersonSelect(
  { placeholder = 'Unassigned', roles, filter, className, allowEmpty = true, ...props },
  ref,
) {
  const { data = [] } = useDirectory();
  const people = data.filter((p) => (!roles || roles.includes(p.role)) && (!filter || filter(p)));
  return (
    <select ref={ref} className={cx('input', className)} {...props}>
      {allowEmpty && <option value="">{placeholder}</option>}
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}{p.designation ? ` · ${p.designation}` : ''}
        </option>
      ))}
    </select>
  );
});

export const ClientSelect = forwardRef(function ClientSelect({ placeholder = 'Internal (no client)', className, ...props }, ref) {
  const { data = [] } = useApi('/api/clients/options', undefined, { staleTime: 60_000 });
  return (
    <select ref={ref} className={cx('input', className)} {...props}>
      <option value="">{placeholder}</option>
      {data.map((c) => (
        <option key={c.id} value={c.id}>{c.name} ({c.client_code})</option>
      ))}
    </select>
  );
});

export const DepartmentSelect = forwardRef(function DepartmentSelect({ placeholder = 'No department', className, ...props }, ref) {
  const { data = [] } = useApi('/api/departments', undefined, { staleTime: 60_000 });
  return (
    <select ref={ref} className={cx('input', className)} {...props}>
      <option value="">{placeholder}</option>
      {data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  );
});

export function useLeadMeta() {
  return useApi('/api/leads/meta', undefined, { staleTime: 60_000 });
}

export function useStageMap() {
  const { data } = useLeadMeta();
  return Object.fromEntries((data?.stages || []).map((s) => [s.key, s]));
}
