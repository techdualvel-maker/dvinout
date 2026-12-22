/* eslint-disable react-refresh/only-export-components */
import { todayStr } from '../../lib/format';
import { Seg } from './index';

export function rangeFor(preset, from, to) {
  const today = todayStr();
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') return { from: todayStr(-6), to: today };
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === 'last30') return { from: todayStr(-29), to: today };
  if (preset === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  return { from, to };
}

const DEFAULT_PRESETS = [['week', 'Last 7 days'], ['month', 'This month'], ['last30', 'Last 30 days'], ['custom', 'Custom']];

export function DateRange({ preset, setPreset, from, setFrom, to, setTo, presets = DEFAULT_PRESETS, onChange }) {
  const wrap = (fn) => (value) => {
    fn(value);
    onChange?.();
  };
  return (
    <>
      <Seg value={preset} onChange={wrap(setPreset)} options={presets} />
      {preset === 'custom' && (
        <span className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="From" className="input input-pill h-10 w-auto" value={from} onChange={(e) => wrap(setFrom)(e.target.value)} />
          <span className="muted">to</span>
          <input type="date" aria-label="To" className="input input-pill h-10 w-auto" value={to} min={from} onChange={(e) => wrap(setTo)(e.target.value)} />
        </span>
      )}
    </>
  );
}
