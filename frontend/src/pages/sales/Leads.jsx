import { useQueryClient } from '@tanstack/react-query';
import { Download, LayoutGrid, Plus } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import LeadForm from '../../components/sales/LeadForm';
import LeadModal from '../../components/sales/LeadModal';
import SalesTabs from '../../components/sales/SalesTabs';
import {
  Avatar, Button, Card, Empty, FilterSelect, Modal, PageHead, Pagination, QueryState, SearchBox, Seg, StatusChip, Toolbar, cx,
} from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { useDirectory, useLeadMeta, useStageMap } from '../../components/ui/pickers';
import { api, download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { PRIORITIES, ink, tint } from '../../lib/constants';
import { fmtDate, fmtDateTime, money } from '../../lib/format';
import { useApi, useDebounced } from '../../lib/hooks';

export default function Leads() {
  const { can } = useAuth();
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: meta } = useLeadMeta();
  const stages = useStageMap();
  const { data: people = [] } = useDirectory();
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebounced(q);
  const status = params.get('status') || '';
  const followUp = params.get('follow_up') || '';
  const assignedTo = params.get('assigned_to') || '';
  const source = params.get('source') || '';
  const openId = params.get('open');

  const filters = { q: search, status, follow_up: followUp, assigned_to: assignedTo, source };
  const query = useApi(can('leads.view_own', 'leads.view_all') ? '/api/leads' : null, { ...filters, page, page_size: 25 });

  if (!can('leads.view_own', 'leads.view_all')) return <Navigate to="/clients" replace />;

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };
  const setStatus = async (lead, key) => {
    try {
      await api(`/api/leads/${lead.id}`, { method: 'PATCH', body: { status: key } });
      queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith('/api/leads') });
    } catch (err) {
      toast.error(err);
    }
  };

  const tabs = [{ key: '', label: 'All leads', color: '#c9a13b' }, ...(meta?.stages || []).filter((s) => s.active)];
  const counts = query.data?.counts || {};

  return (
    <>
      <SalesTabs />
      <PageHead
        title="Leads"
        subtitle={query.data ? `${query.data.total} shown` : 'Every lead and where it stands'}
        actions={
          <>
            {can('leads.export') && (
              <Button icon={Download} onClick={() => download('/api/leads/export', filters).catch(toast.error)}>Export</Button>
            )}
            <Button variant="gold" icon={Plus} onClick={() => setCreating(true)}>New lead</Button>
          </>
        }
      />

      <Card>
        <Toolbar>
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, company, phone, email or ID" />
          <Seg value={followUp} onChange={(v) => setParam('follow_up', v)}
            options={[['', 'Any follow-up'], ['overdue', 'Overdue'], ['today', 'Due today'], ['upcoming', 'Upcoming'], ['none', 'None set']]} />
          {can('leads.view_all') && (
            <FilterSelect label="Assigned to" value={assignedTo} onChange={(v) => setParam('assigned_to', v)}>
              <option value="">Everyone</option>
              <option value="none">Unassigned</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </FilterSelect>
          )}
          <FilterSelect label="Source" value={source} onChange={(v) => setParam('source', v)}>
            <option value="">Any source</option>
            {(meta?.sources || []).map((s) => <option key={s} value={s}>{s}</option>)}
          </FilterSelect>
        </Toolbar>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap">
          {tabs.map((s) => {
            const active = status === (s.key || '');
            const count = s.key ? counts[s.key] || 0 : counts.all || 0;
            return (
              <button
                key={s.key || 'all'}
                type="button"
                onClick={() => setParam('status', s.key)}
                style={active ? { background: s.color, borderColor: s.color, color: '#fff' } : { background: tint(s.color), color: ink(s.color) }}
                className={cx('inline-flex min-w-0 flex-auto items-center justify-center gap-1.75 rounded-full border border-transparent py-1.75 pr-2 pl-3 text-[13px] font-semibold',
                  !active && 'hover:border-current')}
              >
                {!s.key && <LayoutGrid className="size-3.75" />}
                <span className="truncate">{s.label}</span>
                <span className={cx('min-w-5.5 rounded-full px-1.75 py-px text-[11.5px] font-bold', active ? 'bg-white/30' : 'bg-surface')}>{count}</span>
              </button>
            );
          })}
        </div>

        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="data-table min-w-[900px]">
                  <thead>
                    <tr>
                      <th>Lead</th><th>Contact</th>{can('leads.view_all') && <th>Assigned to</th>}
                      <th>Status</th><th>Priority</th><th className="text-right">Value</th><th>Next follow-up</th><th>Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((l) => {
                      const stage = stages[l.status];
                      const overdue = l.next_follow_up_at && Date.parse(l.next_follow_up_at) < Date.now();
                      return (
                        <tr key={l.id} className="clickable" onClick={() => setParam('open', l.id)}>
                          <td>
                            <div className="flex min-w-45 items-center gap-2.75">
                              <Avatar name={l.name} size="sm" color={stage?.color} />
                              <div className="min-w-0"><b className="block truncate">{l.name}</b><span className="muted">{l.company || '—'}</span></div>
                            </div>
                          </td>
                          <td>{l.phone || '—'}<div className="muted">{l.email}</div></td>
                          {can('leads.view_all') && <td>{l.assignee?.name || <span className="muted">Unassigned</span>}</td>}
                          <td onClick={(e) => e.stopPropagation()}>
                            <select
                              aria-label="Status"
                              value={l.status}
                              onChange={(e) => setStatus(l, e.target.value)}
                              style={stage ? { background: tint(stage.color), color: ink(stage.color) } : undefined}
                              className="h-8 max-w-40 min-w-32 cursor-pointer rounded-full border border-transparent pr-2 pl-2.75 text-[12.5px] font-semibold"
                            >
                              {Object.values(stages).filter((s) => s.active || s.key === l.status).map((s) => (
                                <option key={s.key} value={s.key} className="bg-surface text-text">{s.label}</option>
                              ))}
                            </select>
                          </td>
                          <td><StatusChip map={PRIORITIES} value={l.priority} /></td>
                          <td className="text-right font-semibold">{money(l.value)}</td>
                          <td className={cx('whitespace-nowrap', overdue && 'font-semibold text-danger')}>{l.next_follow_up_at ? fmtDateTime(l.next_follow_up_at) : <span className="muted">—</span>}</td>
                          <td className="muted whitespace-nowrap">{fmtDate(l.updated_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty title="No leads match">Try another status or clear the filters.</Empty>}
        </QueryState>
      </Card>

      <Modal open={creating} onClose={() => setCreating(false)} title="New lead" size="lg">
        <LeadForm
          onCancel={() => setCreating(false)}
          onDone={(lead) => {
            setCreating(false);
            toast.ok(`Lead ${lead.lead_code} created.`);
            queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith('/api/leads') });
          }}
        />
      </Modal>
      <LeadModal leadId={openId} onClose={() => setParam('open', '')} />
    </>
  );
}
