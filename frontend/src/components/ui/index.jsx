/* eslint-disable react-refresh/only-export-components */
import { ChevronLeft, ChevronRight, Inbox, Loader2, Search, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { Link, NavLink } from 'react-router';
import { ink, tint } from '../../lib/constants';
import { initials } from '../../lib/format';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

// ---------- buttons ----------

const VARIANTS = {
  gold: 'border-gold bg-gold font-semibold text-ink hover:border-gold-hover hover:bg-gold-hover',
  default: 'border-line bg-surface text-text-soft hover:border-line-strong hover:bg-soft hover:text-text',
  ghost: 'border-transparent bg-transparent font-semibold text-gold-ink hover:bg-gold-tint',
  soft: 'border-transparent bg-soft text-text-soft hover:bg-track hover:text-text',
  danger: 'border-[#f1d3ce] bg-surface text-danger hover:border-[#e9b4ac] hover:bg-danger-tint',
  dangerSolid: 'border-danger bg-danger font-semibold text-white hover:bg-[#a93226]',
};
const SIZES = {
  xs: 'h-7 gap-1 px-2.5 text-[12px]',
  sm: 'h-8 gap-1.5 px-3 text-[12.5px]',
  md: 'h-10 gap-2 px-4 text-[13.5px]',
  lg: 'h-11 gap-2 px-5 text-[14px]',
};

export function Button({ variant = 'default', size = 'md', icon: Icon, loading, className, children, ...props }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full border font-medium whitespace-nowrap',
        'transition-[background,border-color,color,transform] active:translate-y-px disabled:opacity-50',
        VARIANTS[variant], SIZES[size], className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : Icon ? <Icon className="size-4" strokeWidth={2} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, label, className, active, ...props }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      className={cx(
        'grid size-9.5 shrink-0 place-items-center rounded-full border border-line bg-surface text-text-soft',
        'transition hover:border-gold-line hover:bg-gold-tint hover:text-gold-ink',
        active && 'border-gold-line bg-gold-tint text-gold-ink',
        className,
      )}
    >
      <Icon className="size-4.25" strokeWidth={1.8} />
    </button>
  );
}

// ---------- layout ----------

export function PageHead({ title, subtitle, actions, children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[25px] font-semibold tracking-[-0.5px]">{title}</h1>
        {subtitle && <p className="muted mt-1">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, icon, iconColor, action, children, className, bodyClassName }) {
  return (
    <section className={cx('min-w-0 rounded-[18px] border border-line bg-surface p-5 max-sm:p-4', className)}>
      {(title || action) && (
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <h2 className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold tracking-[-0.1px]">
            {icon && <IconChip icon={icon} color={iconColor} />}
            <span className="truncate">{title}</span>
          </h2>
          {action}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function IconChip({ icon: Icon, color, size = 'md' }) {
  const style = color ? { background: tint(color), color: ink(color) } : undefined;
  return (
    <span
      style={style}
      className={cx(
        'grid shrink-0 place-items-center',
        size === 'lg' ? 'size-10 rounded-full' : 'size-7 rounded-[9px]',
        !color && 'bg-gold-tint text-gold-ink',
      )}
    >
      <Icon className={size === 'lg' ? 'size-4.5' : 'size-3.75'} strokeWidth={2} />
    </span>
  );
}

export function MoreLink({ to, children = 'View all' }) {
  return (
    <Link to={to} className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-medium text-muted hover:text-gold-ink">
      {children}
      <ChevronRight className="size-3.5" />
    </Link>
  );
}

// Section sub-pages, styled like the original Employees tabs.
export function SubTabs({ items }) {
  const visible = items.filter((i) => i.show !== false);
  if (visible.length < 2) return null;
  return (
    <nav className="no-scrollbar flex w-full max-w-full gap-0.5 overflow-x-auto rounded-[14px] bg-soft p-1 sm:w-fit sm:rounded-full">
      {visible.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end ?? true}
          className={({ isActive }) =>
            cx(
              'inline-flex flex-1 items-center justify-center gap-2 rounded-[11px] px-3.5 py-1.75 text-[13.5px] whitespace-nowrap sm:flex-none sm:rounded-full',
              isActive
                ? 'bg-surface font-semibold text-text shadow-[0_1px_3px_rgba(28,26,20,0.12)]'
                : 'text-text-soft hover:text-text',
            )
          }
        >
          {Icon && <Icon className="hidden size-4 sm:block" strokeWidth={1.8} />}
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

// Segmented control: a soft track with the active option raised in white.
export function Seg({ value, onChange, options, className }) {
  return (
    <div className={cx('no-scrollbar inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-soft p-1', className)}>
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          className={cx(
            'shrink-0 rounded-full px-3.5 py-1.5 text-[13px] whitespace-nowrap',
            value === key ? 'bg-surface font-semibold text-text shadow-[0_1px_3px_rgba(28,26,20,0.12)]' : 'text-text-soft hover:text-text',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------- data display ----------

export function Chip({ color, children, className, title }) {
  const style = color ? { background: tint(color), color: ink(color) } : undefined;
  return (
    <span
      title={title}
      style={style}
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.75 text-[12px] font-semibold whitespace-nowrap',
        !color && 'bg-soft text-text-soft',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusChip({ map, value, className }) {
  const entry = map[value] || { label: value, color: '#64748b' };
  return <Chip color={entry.color} className={className}>{entry.label}</Chip>;
}

export function Dot({ color, pulse }) {
  return (
    <span className="relative inline-flex size-2.5 shrink-0">
      {pulse && <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ background: color }} />}
      <span className="relative inline-flex size-2.5 rounded-full" style={{ background: color }} />
    </span>
  );
}

export function Avatar({ name, photo, size = 'md', color }) {
  const dims = { xs: 'size-6 text-[10px]', sm: 'size-8.5 text-[12.5px]', md: 'size-11.5 text-[16px]', lg: 'size-16 text-[22px]' }[size];
  if (photo) return <img src={photo} alt="" className={cx('shrink-0 rounded-full object-cover', dims)} />;
  const style = color ? { background: tint(color), color: ink(color) } : undefined;
  return (
    <span
      style={style}
      aria-hidden="true"
      className={cx('grid shrink-0 place-items-center rounded-full font-semibold tracking-[0.4px]', dims, !color && 'bg-gold-tint text-gold-ink')}
    >
      {initials(name)}
    </span>
  );
}

export function PersonCell({ person, sub, size = 'sm' }) {
  if (!person) return <span className="muted">—</span>;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={person.name} photo={person.photo_url} size={size} />
      <span className="min-w-0">
        <b className="block truncate font-semibold">{person.name}</b>
        {sub && <span className="muted block truncate">{sub}</span>}
      </span>
    </span>
  );
}

export function Progress({ value, color, className }) {
  const pct = Math.max(0, Math.min(100, Math.round(value || 0)));
  return (
    <div className={cx('h-1.5 overflow-hidden rounded-full bg-track', className)}>
      <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, background: color || 'var(--color-gold)', minWidth: pct ? 6 : 0 }} />
    </div>
  );
}

// The overview card from the original dashboard.
export function StatCard({ icon, color, title, value, unit, link, footer, onClick }) {
  return (
    <div
      onClick={onClick}
      className={cx('flex min-w-0 flex-col gap-3 rounded-[18px] border border-line bg-surface px-4.5 pt-4 pb-4.5', onClick && 'cursor-pointer hover:border-line-strong')}
    >
      <div className="flex items-center gap-2.5 text-[14px] font-semibold">
        <IconChip icon={icon} color={color} />
        <span className="min-w-0 truncate">{title}</span>
        {link && <span className="ml-auto max-sm:hidden">{link}</span>}
      </div>
      <div className="font-display text-[27px] leading-[1.1] font-semibold tracking-[-0.6px]">
        {value}
        {unit && <small className="ml-1 font-sans text-[13px] font-medium tracking-normal text-muted">{unit}</small>}
      </div>
      {footer && <div className="mt-auto grid gap-2">{footer}</div>}
    </div>
  );
}

export function StatRow({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-2.5 text-[13px] text-text-soft">
      <span>{label}</span>
      <b className="text-text">{value}</b>
    </div>
  );
}

export function InfoGrid({ items }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4.5 gap-y-3.5 sm:grid-cols-2">
      {items.filter(Boolean).map(([label, value, wide]) => (
        <div key={label} className={cx('min-w-0', wide && 'sm:col-span-2')}>
          <dt className="text-[12px] font-medium text-muted">{label}</dt>
          <dd className={cx('mt-0.75 break-words', value ? 'font-semibold' : 'text-muted')}>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Timeline({ items }) {
  if (!items.length) return <p className="muted">Nothing yet.</p>;
  return (
    <ul className="grid gap-3.5">
      {items.map((item) => (
        <li key={item.id} className="flex gap-3 text-[13.5px]">
          <span
            className="mt-1.25 size-2.25 shrink-0 rounded-full"
            style={{ background: item.color || '#c9a13b', boxShadow: `0 0 0 3px ${tint(item.color || '#c9a13b', 0.15)}` }}
          />
          <div className="min-w-0 flex-1">
            <div className="break-words">{item.title}</div>
            {item.body && <div className="mt-1 rounded-xl bg-soft px-3 py-2 whitespace-pre-wrap text-text-soft">{item.body}</div>}
            <div className="muted mt-0.5">{item.meta}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------- states ----------

export function Spinner({ className }) {
  return <Loader2 className={cx('size-5 animate-spin text-muted', className)} />;
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-muted">
      <Spinner /> {label}
    </div>
  );
}

export function Empty({ icon: Icon = Inbox, title = 'Nothing here yet', children }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-9 text-center text-muted">
      <Icon className="size-7 text-line-strong" strokeWidth={1.5} />
      <div className="font-semibold text-text-soft">{title}</div>
      {children && <div className="max-w-sm text-[13px]">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error, className }) {
  if (!error) return null;
  return (
    <div className={cx('rounded-xl bg-danger-tint px-3.5 py-2.5 text-[13px] text-danger', className)}>
      {error.message || String(error)}
    </div>
  );
}

// Loading and error handling for a query, then the content.
export function QueryState({ query, children }) {
  if (query.isLoading) return <Loading />;
  if (query.isError && !query.data) return <ErrorNote error={query.error} />;
  return typeof children === 'function' ? children(query.data) : children;
}

// ---------- inputs ----------

export function Field({ label, error, hint, children, className }) {
  const id = useId();
  return (
    <div className={cx('min-w-0', className)}>
      {label && (
        <label htmlFor={id} className="label">
          {label}
          {hint && <span className="font-normal text-muted"> — {hint}</span>}
        </label>
      )}
      {typeof children === 'function' ? children(id) : children}
      {error && <p className="mt-1 text-[12.5px] text-danger">{error.message || error}</p>}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search', className }) {
  return (
    <div className={cx('relative min-w-55 flex-1 max-sm:min-w-full', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.75 size-4.25 -translate-y-1/2 text-muted" />
      <input
        className="input input-pill h-10 border-transparent bg-soft pl-10.5 hover:border-line focus:bg-surface"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        type="search"
      />
    </div>
  );
}

export function FilterSelect({ value, onChange, children, className, label }) {
  return (
    <select
      aria-label={label}
      className={cx('input input-pill h-10 w-auto min-w-36 pr-8 max-sm:flex-1', className)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {children}
    </select>
  );
}

export function Toolbar({ children }) {
  return <div className="mb-4 flex flex-wrap items-center gap-2.5">{children}</div>;
}

export function Pagination({ page, pageSize, total, onChange }) {
  const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-[13px] text-muted">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex gap-1.5">
        <Button size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Next <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

// ---------- modal ----------

export function Modal({ open, onClose, title, subtitle, children, size = 'md' }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && closeRef.current?.();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    ref.current?.querySelector('input:not([type=hidden]):not([disabled]):not([type=checkbox]), textarea')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);
  if (!open) return null;
  const width = { sm: 'max-w-[440px]', md: 'max-w-[560px]', lg: 'max-w-[760px]', xl: 'max-w-[1000px]' }[size];
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[rgba(28,26,20,0.36)] px-4 py-6 backdrop-blur-[3px] max-sm:items-end max-sm:p-0"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={cx(
          'flex max-h-[calc(100dvh-48px)] w-full flex-col overflow-hidden rounded-3xl bg-surface shadow-[0_30px_80px_rgba(28,26,20,0.22)] animate-pop-in',
          'max-sm:max-h-[94dvh] max-sm:rounded-b-none',
          width,
        )}
      >
        <div className="flex items-start justify-between gap-3 px-6 pt-5.5 pb-2 max-sm:px-4">
          <div className="min-w-0">
            <h2 className="text-[19px] font-semibold tracking-[-0.2px] break-words">{title}</h2>
            {subtitle && <div className="muted mt-0.5">{subtitle}</div>}
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="overflow-y-auto px-6 pt-2 pb-6 max-sm:px-4">{children}</div>
      </div>
    </div>
  );
}

export function FormActions({ onCancel, submitLabel = 'Save', loading, error, danger }) {
  return (
    <>
      <ErrorNote error={error} className="mt-4" />
      <div className="mt-5 flex justify-end gap-2.5">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" variant={danger ? 'dangerSolid' : 'gold'} loading={loading}>{submitLabel}</Button>
      </div>
    </>
  );
}

export function TwoCol({ children, className }) {
  return <div className={cx('grid grid-cols-1 gap-x-3.5 gap-y-3.5 sm:grid-cols-2', className)}>{children}</div>;
}
