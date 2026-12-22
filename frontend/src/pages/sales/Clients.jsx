import { useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import ClientForm from '../../components/sales/ClientForm';
import SalesTabs from '../../components/sales/SalesTabs';
import {
  Avatar, Button, Card, Empty, FilterSelect, Modal, PageHead, Pagination, QueryState, SearchBox, StatusChip, Toolbar,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useDirectory } from '../../components/ui/pickers';
import { useAuth } from '../../lib/auth';
import { CLIENT_STATUS } from '../../lib/constants';
import { money } from '../../lib/format';
import { useApi, useDebounced } from '../../lib/hooks';

export default function Clients() {
  const { can } = useAuth();
  const toast = useFeedback();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: people = [] } = useDirectory();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [manager, setManager] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);
  const query = useApi('/api/clients', { q: search, status, account_manager_id: manager, page, page_size: 25 });

  return (
    <>
      <SalesTabs />
      <PageHead
        title="Clients"
        subtitle={can('clients.view_all') ? 'Every client and the work you do for them' : 'Clients you manage'}
        actions={can('clients.manage') && <Button variant="gold" icon={Plus} onClick={() => setCreating(true)}>New client</Button>}
      />
      <Card>
        <Toolbar>
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, contact, phone, email or ID" />
          <FilterSelect label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }}>
            <option value="">Any status</option>
            {Object.entries(CLIENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </FilterSelect>
          {can('clients.view_all') && (
            <FilterSelect label="Account manager" value={manager} onChange={(v) => { setManager(v); setPage(1); }}>
              <option value="">Any account manager</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </FilterSelect>
          )}
        </Toolbar>
        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="data-table min-w-[820px]">
                  <thead>
                    <tr><th>Client</th><th>Contact</th><th>Account manager</th><th>Services</th><th className="text-right">Projects</th><th className="text-right">Won deals</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {data.items.map((c) => (
                      <tr key={c.id} className="clickable" onClick={() => navigate(`/clients/${c.id}`)}>
                        <td>
                          <div className="flex items-center gap-2.75">
                            <Avatar name={c.name} size="sm" color={CLIENT_STATUS[c.status]?.color} />
                            <div className="min-w-0"><b className="block truncate">{c.name}</b><span className="muted">{c.client_code}</span></div>
                          </div>
                        </td>
                        <td>{c.contact_person || '—'}<div className="muted">{c.phone || c.email}</div></td>
                        <td>{c.account_manager?.name || <span className="muted">—</span>}</td>
                        <td className="max-w-56 truncate">{c.services.join(', ') || <span className="muted">—</span>}</td>
                        <td className="text-right">{c.project_count}</td>
                        <td className="text-right font-semibold">{money(c.deal_value)}</td>
                        <td><StatusChip map={CLIENT_STATUS} value={c.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty icon={Building2} title="No clients yet">Clients are created when a won lead is converted, or added here.</Empty>}
        </QueryState>
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="New client" size="lg">
        <ClientForm
          onCancel={() => setCreating(false)}
          onDone={(client) => {
            setCreating(false);
            toast.ok(`Client ${client.client_code} created.`);
            queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith('/api/clients') });
            navigate(`/clients/${client.id}`);
          }}
        />
      </Modal>
    </>
  );
}
