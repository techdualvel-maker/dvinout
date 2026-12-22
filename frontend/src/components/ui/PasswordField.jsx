import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useState } from 'react';
import { PASSWORD_RULES } from '../../lib/forms';
import { cx } from './index';

export const PasswordInput = forwardRef(function PasswordInput({ className, ...props }, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input ref={ref} type={visible ? 'text' : 'password'} className={cx('input pr-11', className)} {...props} />
      <button
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full p-1.75 text-muted hover:bg-gold-tint hover:text-gold-ink"
      >
        {visible ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
      </button>
    </div>
  );
});

// The strength meter and rule list from the original sign-up form.
export function PasswordRules({ value = '' }) {
  let passed = PASSWORD_RULES.filter(([, , test]) => test(value)).length;
  if (value.length >= 14 && passed === 5) passed = 6;
  const colors = ['#c0392b', '#c0392b', '#e08b2a', '#e0b02a', '#d4af37', '#1e8e5a'];
  return (
    <div className="mt-2">
      <div className="h-1.5 overflow-hidden rounded-full bg-track">
        <i className="block h-full rounded-full transition-all" style={{ width: `${(passed / 6) * 100}%`, background: colors[Math.max(passed - 1, 0)] }} />
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-0.5 text-[12px] text-muted">
        {PASSWORD_RULES.map(([key, label, test]) => (
          <li key={key} className={test(value) ? 'text-ok' : ''}>{test(value) ? '✓' : '○'} {label}</li>
        ))}
      </ul>
    </div>
  );
}
