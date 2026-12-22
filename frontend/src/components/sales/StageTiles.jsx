import { ChevronRight, CircleDot, Handshake, XCircle } from 'lucide-react';
import { Link } from 'react-router';
import { ink, tint } from '../../lib/constants';

const ICONS = { open: CircleDot, won: Handshake, lost: XCircle };

// The pastel pipeline tiles from the original dashboard: one per lead status, each a link to its list.
// `compact` is a two-column list for narrow cards, where tiles would truncate their labels.
export default function StageTiles({ stages, compact = false }) {
  if (compact) {
    return (
      <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
        {stages.map((s) => (
          <li key={s.key}>
            <Link to={`/leads?status=${s.key}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-soft">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
              <span className="min-w-0 flex-1 truncate text-text-soft">{s.label}</span>
              <b className="tabular-nums">{s.count}</b>
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stages.map((s) => {
        const Icon = ICONS[s.kind] || CircleDot;
        return (
          <Link
            key={s.key}
            to={`/leads?status=${s.key}`}
            className="group relative flex items-center gap-2.75 rounded-2xl border border-transparent py-3.25 pr-6.5 pl-3.25 transition hover:-translate-y-px"
            style={{ background: tint(s.color) }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = tint(s.color, 0.4); }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}
          >
            <span className="grid size-9.5 shrink-0 place-items-center rounded-full bg-surface shadow-[0_1px_2px_rgba(28,26,20,0.06)]" style={{ color: ink(s.color) }}>
              <Icon className="size-4.25" strokeWidth={2} />
            </span>
            <span className="min-w-0">
              <span className="block font-display text-[20px] leading-[1.1] font-semibold">{s.count}</span>
              <span className="block truncate text-[12.5px] text-text-soft">{s.label}</span>
            </span>
            <ChevronRight className="absolute top-1/2 right-2.25 size-3.75 -translate-y-1/2 opacity-60" style={{ color: ink(s.color) }} />
          </Link>
        );
      })}
    </div>
  );
}
