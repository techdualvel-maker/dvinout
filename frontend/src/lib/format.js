// Every time is shown in the company's timezone, not the browser's, so a manager abroad and the
// office see the same clock times. Calendar dates (YYYY-MM-DD) carry no time and are shown as-is.

let zone = 'Asia/Kolkata';
let currency = 'INR';

export function configureFormatting({ timezone, currency: cur }) {
  if (timezone) zone = timezone;
  if (cur) currency = cur;
}

export const companyZone = () => zone;

const isDateOnly = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function asDate(value) {
  if (!value) return null;
  if (isDateOnly(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12));
  }
  return value instanceof Date ? value : new Date(value);
}

export function fmtDate(value, opts = {}) {
  const d = asDate(value);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', ...opts,
    timeZone: isDateOnly(value) ? 'UTC' : zone,
  });
}

export function fmtDay(value) {
  return fmtDate(value, { weekday: 'short', year: undefined });
}

export function fmtTime(value) {
  const d = asDate(value);
  return d ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone }) : '';
}

export function fmtDateTime(value) {
  const d = asDate(value);
  if (!d) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone,
  });
}

export function fmtRelative(value) {
  const d = asDate(value);
  if (!d) return '';
  const seconds = Math.round((d.getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(seconds / 86400), 'day');
  return fmtDate(d);
}

// "7h 05m"; with seconds for the live clock: "7:05:09"
export function fmtDuration(seconds, { clock = false, empty = '—' } = {}) {
  if (seconds === null || seconds === undefined) return empty;
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (clock) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function fmtHours(seconds) {
  return seconds ? (seconds / 3600).toFixed(1) : '0.0';
}

export function money(value, { compact = false } = {}) {
  const n = Number(value) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency, maximumFractionDigits: 0,
    ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}),
  }).format(n);
}

function zoneParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

// Today's date in the company timezone, YYYY-MM-DD.
export function todayStr(offsetDays = 0) {
  const p = zoneParts(new Date(Date.now() + offsetDays * 86400000));
  return `${p.year}-${p.month}-${p.day}`;
}

export function monthStr(date = new Date()) {
  const p = zoneParts(date);
  return `${p.year}-${p.month}`;
}

// A stored instant as the value of a <input type="datetime-local">, in company time. The server reads
// such values back as company-local wall time.
export function toLocalInput(value) {
  const d = asDate(value);
  if (!d) return '';
  const p = zoneParts(d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

export const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
