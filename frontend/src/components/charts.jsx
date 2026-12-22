// Charts follow one spec: thin bars (<= 24px) with 4px rounded ends on a single baseline, hairline
// solid grid, recessive axes, a legend for two or more series, selective direct labels, and a hover
// tooltip. Colours are validated (scripts/validate_palette.js): new = blue, won = aqua, everywhere.
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtDuration, money } from '../lib/format';

export const SERIES = { new: '#2a78d6', won: '#1baf7a' };
const GRID = '#ebe7de';
const AXIS = { fontSize: 12, fill: '#7a7466' };

const monthLabel = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });

function TooltipBox({ active, payload, label, format, labelFormat }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px] shadow-[0_8px_24px_rgba(28,26,20,0.12)]">
      <div className="mb-1 font-semibold">{labelFormat ? labelFormat(label) : label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-text-soft">
          <span className="size-2.5 rounded-sm" style={{ background: p.color }} />
          {p.name}: <b className="text-text">{format ? format(p.value, p.payload) : p.value}</b>
        </div>
      ))}
    </div>
  );
}

function Legend({ items }) {
  return (
    <div className="mb-2 flex flex-wrap gap-3.5 text-[12.5px] text-text-soft">
      {items.map(([color, label]) => (
        <span key={label} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: color }} />{label}</span>
      ))}
    </div>
  );
}

const cursor = { fill: 'rgba(28,26,20,0.04)' };

function NoData({ children, height }) {
  return <div className="grid place-items-center text-[13px] text-muted" style={{ height }}>{children}</div>;
}

// New leads vs leads won, per month: two series of the same unit on one axis.
export function MonthlyLeadsChart({ data }) {
  if (!data.some((d) => d.new || d.won)) return <NoData height={240}>No leads in the last six months yet.</NoData>;
  return (
    <div>
      <Legend items={[[SERIES.new, 'New leads'], [SERIES.won, 'Won']]} />
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 18, right: 4, left: -18, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="month" tickFormatter={monthLabel} tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} />
          <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
          <Tooltip cursor={cursor} content={<TooltipBox labelFormat={monthLabel} />} />
          <Bar dataKey="new" name="New leads" fill={SERIES.new} maxBarSize={24} radius={[4, 4, 0, 0]} />
          <Bar dataKey="won" name="Won" fill={SERIES.won} maxBarSize={24} radius={[4, 4, 0, 0]}>
            <LabelList dataKey="won" position="top" style={{ fontSize: 11, fill: '#4a463c', fontWeight: 600 }} formatter={(v) => (v ? v : '')} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// Value of deals won, per month. A different unit from the counts, so it gets its own chart.
export function WonValueChart({ data }) {
  if (!data.some((d) => d.value)) return <NoData height={220}>No deals won in the last six months yet.</NoData>;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 18, right: 4, left: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={monthLabel} tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} width={64} tickFormatter={(v) => money(v, { compact: true })} />
        <Tooltip cursor={cursor} content={<TooltipBox labelFormat={monthLabel} format={(v) => money(v)} />} />
        <Bar dataKey="value" name="Won value" fill={SERIES.won} maxBarSize={24} radius={[4, 4, 0, 0]}>
          <LabelList dataKey="value" position="top" style={{ fontSize: 11, fill: '#4a463c', fontWeight: 600 }} formatter={(v) => (v ? money(v, { compact: true }) : '')} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// Net working hours recorded per day; the tooltip adds how many people were active.
export function DailyHoursChart({ data }) {
  const rows = data.map((d) => ({ ...d, hours: Math.round((d.net_seconds / 3600) * 10) / 10 }));
  if (!rows.some((d) => d.net_seconds)) return <NoData height={200}>No working time recorded in the last seven days.</NoData>;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={rows} margin={{ top: 18, right: 4, left: -18, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="date" tickFormatter={dayLabel} tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} />
        <Tooltip
          cursor={cursor}
          content={<TooltipBox labelFormat={dayLabel} format={(v, row) => `${fmtDuration(row.net_seconds)} · ${row.people} people`} />}
        />
        <Bar dataKey="hours" name="Net working hours" fill={SERIES.new} maxBarSize={24} radius={[4, 4, 0, 0]}>
          <LabelList dataKey="hours" position="top" style={{ fontSize: 11, fill: '#4a463c', fontWeight: 600 }} formatter={(v) => (v ? `${v}h` : '')} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// A single measure across named categories, drawn as labelled bars in one colour.
export function BarList({ items, format = (v) => v, color = SERIES.new, empty = 'No data yet.' }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="grid gap-2.5">
      {items.map((i) => (
        <li key={i.label} className="grid grid-cols-[minmax(90px,140px)_1fr_auto] items-center gap-3 text-[13px]" title={`${i.label}: ${format(i.value)}`}>
          <span className="truncate text-text-soft">{i.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-track">
            <span className="block h-full rounded-full" style={{ width: `${(i.value / max) * 100}%`, minWidth: i.value ? 6 : 0, background: i.color || color }} />
          </span>
          <b className="min-w-8 text-right tabular-nums">{format(i.value)}</b>
        </li>
      ))}
    </ul>
  );
}
