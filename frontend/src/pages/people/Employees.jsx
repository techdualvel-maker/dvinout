import { useQueryClient } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import EmployeeForm, { CredentialsDialog, PeopleTabs } from '../../components/people/EmployeeForm';
import {
  Button, Card, Chip, Empty, FilterSelect, Modal, PageHead, Pagination, PersonCell, QueryState, SearchBox, StatusChip, Toolbar,
} from '../../components/ui';
import { DepartmentSelect } from '../../components/ui/pickers';
import { useAuth } from '../../lib/auth';
import { EMPLOYMENT_STATUS, ROLES } from '../../lib/constants';
import { fmtDate, fmtRelative } from '../../lib/format';
import { useApi, useDebounced } from '../../lib/hooks';

export default function Employees() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('');
  const [status, setStatus] = useState('');
  const [account, setAccount] = useState('active');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [credentials, setCredentials] = useState(null);
  const search = useDebounced(q);
  const query = useApi('/api/employees', {
    q: search, department_id: department, designation, employment_status: status, account, role, page, page_size: 50,
  });
  const reset = (fn) => (v) => { fn(v); setPage(1); };

  return (
    <>
      <PeopleTabs />
      <PageHead
        title="Employees"
        subtitle={query.data ? `${query.data.total} ${account === 'inactive' ? 'deactivated' : account ? 'active' : ''} people` : 'Everyone in the company'}
        actions={can('employees.manage') && <Button variant="gold" icon={Plus} onClick={() => setCreating(true)}>Add employee</Button>}
      />
      <Card>
        <Toolbar>
          <SearchBox value={q} onChange={reset(setQ)} placeholder="Search name, email, phone, ID or designation" />
          <DepartmentSelect className="input-pill h-10 w-auto min-w-40 max-sm:flex-1" placeholder="All departments" value={department} onChange={(e) => reset(setDepartment)(e.target.value)} />
          <FilterSelect label="Designation" value={designation} onChange={reset(setDesignation)}>
            <option value="">Any designation</option>
            {(query.data?.designations || []).map((d) => <option key={d} value={d}>{d}</option>)}
          </FilterSelect>
          <FilterSelect label="Employment status" value={status} onChange={reset(setStatus)}>
            <option value="">Any employment status</option>
            {Object.entries(EMPLOYMENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </FilterSelect>
          <FilterSelect label="Role" value={role} onChange={reset(setRole)}>
            <option value="">Any role</option>
            {ROLES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </FilterSelect>
          <FilterSelect label="Account" value={account} onChange={reset(setAccount)}>
            <option value="active">Active accounts</option>
            <option value="inactive">Deactivated</option>
            <option value="">All accounts</option>
          </FilterSelect>
        </Toolbar>
        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="data-table min-w-[900px]">
                  <thead>
                    <tr><th>Employee</th><th>Department</th><th>Role</th><th>Reports to</th><th>Joined</th><th>Status</th><th>Last sign-in</th></tr>
                  </thead>
                  <tbody>
                    {data.items.map((e) => (
                      <tr key={e.id} className={`clickable ${e.is_active ? '' : 'opacity-55'}`} onClick={() => navigate(`/people/${e.id}`)}>
                        <td><PersonCell person={{ name: e.full_name, photo_url: e.photo_url }} sub={`${e.employee_code}${e.designation ? ` · ${e.designation}` : ''}`} /></td>
                        <td>{e.department || <span className="muted">—</span>}</td>
                        <td>{e.role_label}</td>
                        <td>{e.reporting_manager?.name || <span className="muted">—</span>}</td>
                        <td className="whitespace-nowrap">{e.joining_date ? fmtDate(e.joining_date) : <span className="muted">—</span>}</td>
                        <td>
                          <span className="flex flex-wrap gap-1.5">
                            <StatusChip map={EMPLOYMENT_STATUS} value={e.employment_status} />
                            {!e.is_active && <Chip>Deactivated</Chip>}
                            {e.must_change_password && e.is_active && <Chip color="#c9a13b">Temporary password</Chip>}
                          </span>
                        </td>
                        <td className="muted whitespace-nowrap">{e.last_login_at ? fmtRelative(e.last_login_at) : 'Never'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty icon={Users} title="Nobody matches these filters" />}
        </QueryState>
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="Add employee" size="lg">
        <EmployeeForm
          onCancel={() => setCreating(false)}
          onDone={(result) => {
            setCreating(false);
            setCredentials({ name: result.employee.full_name, email: result.login.email, password: result.login.password });
            queryClient.invalidateQueries({ predicate: (qq) => ['/api/employees', '/api/directory'].some((p) => String(qq.queryKey[0]).startsWith(p)) });
          }}
        />
      </Modal>
      <CredentialsDialog credentials={credentials} onClose={() => setCredentials(null)} />
    </>
  );
}
