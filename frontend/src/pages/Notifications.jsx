import { useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, Empty, PageHead, Pagination, QueryState, Seg, cx } from '../components/ui';
import { useFeedback } from '../components/ui/feedback';
import { api } from '../lib/api';
import { fmtDateTime, fmtRelative } from '../lib/format';
import { useApi } from '../lib/hooks';

export default function Notifications() {
  const toast = useFeedback();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const query = useApi('/api/notifications', { unread: filter === 'unread', page, page_size: 30 });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/notifications') });

  const open = async (n) => {
    if (!n.read_at) {
      await api(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
      refresh();
    }
    if (n.link) navigate(n.link);
  };
  const markAll = async () => {
    try {
      const { marked } = await api('/api/notifications/read-all', { method: 'POST' });
      refresh();
      toast.ok(`Marked ${marked} as read.`);
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <PageHead
        title="Notifications"
        subtitle="Assignments, approvals, deadlines and reminders."
        actions={<Button onClick={markAll} disabled={!query.data?.unread}>Mark all as read</Button>}
      />
      <Card>
        <Seg value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[['all', 'All'], ['unread', `Unread${query.data ? ` (${query.data.unread})` : ''}`]]} className="mb-4" />
        <QueryState query={query}>
          {(data) => data.items.length ? (
            <>
              <ul className="grid gap-1.5">
                {data.items.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => open(n)}
                      className={cx('flex w-full items-start gap-3 rounded-[14px] px-3.5 py-3 text-left hover:bg-soft', !n.read_at && 'bg-gold-tint/60')}>
                      <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-line' : 'bg-gold')} />
                      <span className="min-w-0 flex-1">
                        <b className="block">{n.title}</b>
                        {n.body && <span className="block text-text-soft">{n.body}</span>}
                      </span>
                      <span className="muted shrink-0 text-[12px]" title={fmtDateTime(n.created_at)}>{fmtRelative(n.created_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <Pagination page={page} pageSize={data.page_size} total={data.total} onChange={setPage} />
            </>
          ) : <Empty icon={Bell} title={filter === 'unread' ? "You're all caught up" : 'No notifications yet'} />}
        </QueryState>
      </Card>
    </>
  );
}
