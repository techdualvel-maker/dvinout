import {
  BarChart3, Bell, BriefcaseBusiness, CalendarDays, Clock, KeyRound, LayoutGrid, LogOut, Settings, TrendingUp, Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { ATTENDANCE_STATES } from '../../lib/constants';
import { fmtDuration, fmtRelative } from '../../lib/format';
import { useAction, useApi, useNow } from '../../lib/hooks';
import { Avatar, Button, Dot, IconButton, cx } from '../ui';

export function navItems(can, isSuperAdmin) {
  return [
    { to: '/', label: 'Dashboard', icon: LayoutGrid, match: ['/'] },
    { to: '/attendance', label: 'Attendance', icon: Clock, match: ['/attendance'] },
    {
      to: '/leads', label: 'Sales', icon: TrendingUp, match: ['/leads', '/clients'],
      show: can('leads.view_own', 'leads.view_all', 'clients.view_all', 'clients.manage'),
    },
    { to: '/tasks', label: 'Work', icon: BriefcaseBusiness, match: ['/tasks', '/projects'] },
    { to: '/leave', label: 'Leave', icon: CalendarDays, match: ['/leave'] },
    { to: '/people', label: 'People', icon: Users, match: ['/people'], show: can('employees.view', 'employees.manage') },
    {
      to: '/reports', label: 'Reports', icon: BarChart3, match: ['/reports'],
      show: can('reports.attendance', 'reports.leave', 'reports.sales', 'reports.projects'),
    },
    {
      to: '/settings', label: 'Settings', icon: Settings, match: ['/settings'],
      show: isSuperAdmin || can('settings.manage', 'audit.view', 'leave.configure'),
    },
  ].filter((item) => item.show !== false);
}

function isActive(item, pathname) {
  return item.match.some((m) => (m === '/' ? pathname === '/' : pathname === m || pathname.startsWith(`${m}/`)));
}

// Always-visible clock state, so nobody wonders whether they are still clocked in.
function AttendancePill() {
  const { data } = useApi('/api/attendance/current', undefined, { refetchInterval: 120_000 });
  const now = useNow(1000, data?.server_time);
  if (!data) return null;
  const state = ATTENDANCE_STATES[data.state];
  let seconds = null;
  if (data.session) {
    const open = data.session.breaks.find((b) => b.status === 'open');
    seconds = (now - Date.parse(open ? open.started_at : data.session.clock_in_at)) / 1000;
  }
  return (
    <Link
      to="/attendance"
      title="Your attendance"
      className="hidden h-9.5 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-text-soft hover:border-gold-line hover:bg-gold-tint md:inline-flex"
    >
      <Dot color={state.color} pulse={data.state !== 'off_duty'} />
      {state.label}
      {seconds !== null && <span className="font-mono text-[12px] text-muted tabular-nums">{fmtDuration(seconds, { clock: true })}</span>}
    </Link>
  );
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  const { data: count } = useApi('/api/notifications/unread-count', undefined, { refetchInterval: 60_000 });
  const list = useApi(open ? '/api/notifications' : null, { page_size: 8 });
  const markAll = useAction(() => api('/api/notifications/read-all', { method: 'POST' }), { invalidate: ['/api/notifications'] });
  const markOne = useAction((id) => api(`/api/notifications/${id}/read`, { method: 'POST' }), { invalidate: ['/api/notifications'] });

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const unread = count?.unread || 0;
  return (
    <div className="relative" ref={ref}>
      <IconButton icon={Bell} label="Notifications" active={open} onClick={() => setOpen((v) => !v)} />
      {unread > 0 && (
        <span className="pointer-events-none absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-[10.5px] font-bold text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
      {open && (
        <div className="absolute top-12 right-0 z-40 w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-[20px] border border-line bg-surface shadow-[0_20px_60px_rgba(28,26,20,0.18)] animate-pop-in max-sm:fixed max-sm:top-20 max-sm:right-3">
          <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
            <b>Notifications</b>
            <Button size="xs" variant="ghost" disabled={!unread} onClick={() => markAll.mutate()}>Mark all read</Button>
          </div>
          <ul className="max-h-[60vh] overflow-y-auto">
            {(list.data?.items || []).map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={cx('flex w-full gap-3 px-4 py-3 text-left hover:bg-soft', !n.read_at && 'bg-gold-tint/50')}
                  onClick={() => {
                    if (!n.read_at) markOne.mutate(n.id);
                    setOpen(false);
                    if (n.link) navigate(n.link);
                  }}
                >
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-gold')} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{n.title}</span>
                    {n.body && <span className="block text-[13px] text-text-soft">{n.body}</span>}
                    <span className="muted block text-[12px]">{fmtRelative(n.created_at)}</span>
                  </span>
                </button>
              </li>
            ))}
            {list.data && !list.data.items.length && <li className="muted px-4 py-8 text-center">You're all caught up.</li>}
          </ul>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-line-soft px-4 py-2.5 text-center text-[13px] font-semibold text-gold-ink hover:bg-gold-tint">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  );
}

export default function AppShell() {
  const { me, can, isSuperAdmin, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const items = navItems(can, isSuperAdmin);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="min-h-screen pb-6">
      <header className="sticky top-3 z-30 mx-auto mt-3 flex w-[calc(100%-32px)] max-w-[1320px] items-center gap-5 rounded-[18px] border border-line bg-surface py-2 pr-2.5 pl-3.5 shadow-[0_0_0_12px_var(--color-salt)] max-[1320px]:flex-wrap max-[1320px]:gap-x-3.5 max-[1320px]:gap-y-1.5 max-sm:top-2.5 max-sm:w-[calc(100%-20px)] max-sm:shadow-[0_0_0_10px_var(--color-salt)]">
        <Link to="/" className="flex shrink-0 items-center gap-2.25 font-display text-[17px] font-semibold tracking-[0.2px] max-[1320px]:flex-1">
          <img src="/logo-mark.png" alt="" className="w-8.5" />
          <span>Dual<span className="text-gold-ink">Vel</span></span>
          <span className="rounded-full bg-gold-tint px-2 py-0.5 font-sans text-[10.5px] font-bold tracking-[1.4px] text-gold-ink">CRM</span>
        </Link>

        <nav className="no-scrollbar flex min-w-0 flex-1 gap-0.5 overflow-x-auto max-[1320px]:order-3 max-[1320px]:basis-full max-[1320px]:pb-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = isActive(item, pathname);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cx(
                  'inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-[14px] whitespace-nowrap 2xl:px-3.5',
                  active ? 'bg-gold-tint font-semibold text-gold-ink' : 'font-medium text-text-soft hover:bg-soft hover:text-text',
                )}
              >
                <Icon className="hidden size-4.25 2xl:block" strokeWidth={1.8} />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <AttendancePill />
          <NotificationBell />
          <Link to={`/people/${me.id}`} className="ml-1 hidden items-center gap-2.5 lg:flex" title="My profile">
            <div className="text-right leading-tight max-[1440px]:hidden">
              <div className="text-[13.5px] font-semibold">{me.employee?.name}</div>
              <div className="text-[12px] text-muted">{me.role_label}</div>
            </div>
            <Avatar name={me.employee?.name} photo={me.employee?.photo_url} size="sm" />
          </Link>
          <IconButton icon={KeyRound} label="Change password" onClick={() => navigate('/account/password')} />
          <Button
            className="h-9.5 hover:border-gold-line hover:bg-gold-tint hover:text-gold-ink max-[1440px]:w-9.5 max-[1440px]:px-0"
            icon={LogOut}
            onClick={logout}
            title="Sign out"
          >
            <span className="max-[1440px]:hidden">Logout</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto mt-4 grid min-h-[calc(100vh-104px)] w-[calc(100%-32px)] max-w-[1320px] grid-cols-[minmax(0,1fr)] content-start gap-5.5 rounded-[22px] border border-line bg-surface px-7.5 pt-7 pb-10 max-[900px]:px-4.5 max-sm:mt-3.5 max-sm:w-[calc(100%-20px)] max-sm:rounded-[18px] max-sm:px-3.5 max-sm:pt-4.5">
        <Outlet />
      </main>
    </div>
  );
}
