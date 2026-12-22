import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, CalendarClock, Clock, Lock, Mail, ShieldCheck, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, ErrorNote, Field, TwoCol, cx } from '../components/ui';
import { PasswordInput, PasswordRules } from '../components/ui/PasswordField';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { optionalPhone, strongPassword } from '../lib/forms';

const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter your email or phone number.'),
  password: z.string().min(1, 'Enter your password.'),
});

const sixDigits = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.');

const setupSchema = z
  .object({
    company_name: z.string().trim().min(1, 'Enter the company name.').max(80),
    full_name: z.string().trim().min(2, 'Enter your full name.').max(80),
    email: z.string().trim().email('Enter a valid email.'),
    code: sixDigits,
    phone: optionalPhone,
    password: strongPassword,
    confirm_password: z.string(),
  })
  .refine((v) => v.password === v.confirm_password, { message: 'Passwords do not match.', path: ['confirm_password'] });

const FEATURES = [
  [Clock, 'Flexible attendance', 'Clock in, breaks and clock out whenever work needs it.'],
  [Users, 'Leads to clients', 'Every lead, follow-up and deal in one pipeline.'],
  [CalendarClock, 'Projects, tasks and leave', 'Work, deadlines and time off for the whole team.'],
];

function IconInput({ icon: Icon, className, children }) {
  return (
    <div className={cx('relative [&_.input]:pl-10.5', className)}>
      <Icon className="pointer-events-none absolute top-1/2 left-3.5 z-10 size-4.5 -translate-y-1/2 text-muted" strokeWidth={1.8} />
      {children}
    </div>
  );
}

// Seconds left before another code may be asked for. Set it to start the count.
function useCountdown(start = 0) {
  const [left, setLeft] = useState(start);
  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return [left, setLeft];
}

const codeInputProps = {
  className: 'input text-[18px] font-semibold tracking-[6px] placeholder:text-[14px] placeholder:font-normal placeholder:tracking-normal',
  inputMode: 'numeric',
  autoComplete: 'one-time-code',
  maxLength: 6,
  placeholder: '6-digit code',
};

// Second sign-in step: the code emailed after the password was accepted.
function CodeStep({ pending, onBack }) {
  const { verifyLogin, resendCode } = useAuth();
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState(pending.email);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [wait, setWait] = useCountdown(pending.resend_in);

  const verify = async (event) => {
    event.preventDefault();
    setNotice(null);
    if (!/^\d{6}$/.test(code)) {
      setError(new Error('Enter the 6-digit code from the email.'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await verifyLogin(pending.challenge, code);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    setNotice(null);
    setResending(true);
    try {
      const data = await resendCode(pending.challenge);
      setSentTo(data.email);
      setWait(data.resend_in);
      setCode('');
      setNotice('A new code is on its way. Only the newest code works.');
    } catch (err) {
      setError(err);
    } finally {
      setResending(false);
    }
  };

  return (
    <form onSubmit={verify} className="grid gap-3.5" noValidate>
      <div className="flex items-start gap-3 rounded-xl bg-gold-tint px-3.5 py-3 text-[13.5px] leading-[1.45]">
        <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-gold-ink" strokeWidth={1.8} />
        <p>We emailed a 6-digit code to <b>{sentTo}</b>. It expires in 10 minutes. Check your spam folder if you can't find it.</p>
      </div>
      <Field label="Verification code">
        {(id) => (
          <input id={id} {...codeInputProps} autoFocus value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        )}
      </Field>
      {notice && <p className="muted">{notice}</p>}
      <ErrorNote error={error} />
      <Button type="submit" variant="gold" size="lg" className="mt-2 w-full" loading={busy}>Verify and sign in</Button>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 font-semibold text-muted hover:text-text">
          <ArrowLeft className="size-3.5" strokeWidth={2} /> Back
        </button>
        <button type="button" onClick={resend} disabled={wait > 0 || resending}
          className="font-semibold text-gold-ink hover:underline disabled:text-muted disabled:no-underline">
          {resending ? 'Sending…' : wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
        </button>
      </div>
    </form>
  );
}

function LoginForm() {
  const { login } = useAuth();
  const [error, setError] = useState(null);
  // After the password step: { challenge, email, resend_in } for the code step.
  const [pending, setPending] = useState(null);
  const { register, handleSubmit, formState } = useForm({ resolver: zodResolver(loginSchema) });
  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      setPending(await login(values.identifier, values.password));
    } catch (err) {
      setError(err);
    }
  });
  if (pending) return <CodeStep pending={pending} onBack={() => setPending(null)} />;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <Field label="Phone number or email" error={formState.errors.identifier}>
        {(id) => (
          <IconInput icon={Mail}>
            <input id={id} className="input" autoComplete="username" placeholder="you@company.com or 9876543210" {...register('identifier')} />
          </IconInput>
        )}
      </Field>
      <Field label="Password" error={formState.errors.password}>
        {(id) => (
          <IconInput icon={Lock}>
            <PasswordInput id={id} autoComplete="current-password" placeholder="Enter your password" {...register('password')} />
          </IconInput>
        )}
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" variant="gold" size="lg" className="mt-2 w-full" loading={formState.isSubmitting}>Login</Button>
      <p className="muted text-center">Only invited users can sign in. Contact your admin for access.</p>
    </form>
  );
}

function SetupForm() {
  const { setup, sendSetupCode } = useAuth();
  const [error, setError] = useState(null);
  // The code request for the email: { challenge, email (masked), to (as typed) }.
  const [sent, setSent] = useState(null);
  const [sending, setSending] = useState(false);
  const [codeError, setCodeError] = useState(null);
  const [wait, setWait] = useCountdown();
  const { register, handleSubmit, formState, watch, trigger, getValues } = useForm({
    resolver: zodResolver(setupSchema),
    defaultValues: { company_name: 'DualVel' },
  });
  const typedEmail = (watch('email') || '').trim().toLowerCase();
  const sentHere = sent && sent.to === typedEmail;

  const sendCode = async () => {
    setCodeError(null);
    if (!(await trigger('email'))) return;
    const to = getValues('email').trim().toLowerCase();
    setSending(true);
    try {
      const data = await sendSetupCode(to);
      setSent({ ...data, to });
      setWait(data.resend_in);
    } catch (err) {
      setCodeError(err);
    } finally {
      setSending(false);
    }
  };

  const submit = handleSubmit(async (values) => {
    setError(null);
    if (!sentHere) {
      setError(new Error('Send a code to your work email, then enter it.'));
      return;
    }
    try {
      await setup({ ...values, challenge: sent.challenge, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    } catch (err) {
      setError(err);
    }
  });
  const e = formState.errors;
  return (
    <form onSubmit={submit} className="grid gap-3.5" noValidate>
      <Field label="Company name" error={e.company_name}>{(id) => <input id={id} className="input" {...register('company_name')} />}</Field>
      <TwoCol>
        <Field label="Your full name" error={e.full_name}>{(id) => <input id={id} className="input" autoComplete="name" {...register('full_name')} />}</Field>
        <Field label="Phone number" error={e.phone}>{(id) => <input id={id} className="input" autoComplete="tel" placeholder="+91 9876543210" {...register('phone')} />}</Field>
      </TwoCol>
      <Field label="Work email" error={e.email}>
        {(id) => (
          <div className="flex gap-2">
            <IconInput icon={Mail} className="min-w-0 flex-1">
              <input id={id} className="input" type="email" autoComplete="email" {...register('email')} />
            </IconInput>
            <Button size="lg" onClick={sendCode} loading={sending} disabled={wait > 0 && sentHere}>
              {wait > 0 && sentHere ? `Resend ${wait}s` : sentHere ? 'Resend code' : 'Send code'}
            </Button>
          </div>
        )}
      </Field>
      {sent && (
        <p className="muted -mt-1.5">
          {sentHere
            ? <>Code sent to <b>{sent.email}</b>. It expires in 10 minutes. Check spam if you can't find it.</>
            : 'The email changed. Send a code to the new address.'}
        </p>
      )}
      <ErrorNote error={codeError} />
      <Field label="Email code" error={e.code}>{(id) => <input id={id} {...codeInputProps} {...register('code')} />}</Field>
      <TwoCol>
        <Field label="Password" error={e.password}>{(id) => <PasswordInput id={id} autoComplete="new-password" {...register('password')} />}</Field>
        <Field label="Re-enter password" error={e.confirm_password}>{(id) => <PasswordInput id={id} autoComplete="new-password" {...register('confirm_password')} />}</Field>
      </TwoCol>
      <PasswordRules value={watch('password')} />
      <ErrorNote error={error} />
      <Button type="submit" variant="gold" size="lg" className="mt-2 w-full" loading={formState.isSubmitting}>Create Super Admin account</Button>
    </form>
  );
}

export default function Login() {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [view, setView] = useState('login');

  useEffect(() => {
    api('/api/auth/setup-status')
      .then((d) => {
        setNeedsSetup(d.needs_setup);
        if (d.needs_setup) setView('setup');
      })
      .catch(() => {});
  }, []);

  return (
    <div className="grid h-dvh grid-cols-[1.05fr_1fr] gap-3.5 p-3.5 max-[950px]:grid-cols-1 max-sm:h-auto max-sm:min-h-dvh max-sm:p-2.5">
      <aside className="relative flex flex-col overflow-hidden rounded-[22px] border border-gold-line bg-gold-tint px-12 py-[clamp(24px,5vh,44px)] max-[950px]:hidden">
        <div className="flex items-center gap-3.5">
          <img src="/logo-mark.png" alt="" className="w-8.5" />
          <div>
            <h1 className="text-[19px] font-semibold tracking-[0.2px]">DualVel</h1>
            <p className="text-[12.5px] tracking-[0.4px] text-muted">Client Growth = Our Growth</p>
          </div>
        </div>
        <div className="my-auto max-w-[540px]">
          <span className="inline-flex items-center gap-2.25 rounded-full bg-surface px-3.75 py-1.75 text-[13px] font-semibold text-gold-ink">
            <i className="size-1.75 rounded-full bg-gold" /> People, sales and projects
          </span>
          <h2 className="mt-[clamp(14px,3vh,24px)] mb-[clamp(20px,5vh,40px)] text-[clamp(30px,3.2vw,46px)] leading-[1.12] font-semibold tracking-[-0.8px]">
            Your whole workday — <em className="text-gold-ink not-italic">in one place.</em>
          </h2>
          <ul className="grid gap-[clamp(14px,3vh,24px)]">
            {FEATURES.map(([Icon, title, text]) => (
              <li key={title} className="flex items-start gap-3.75">
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-surface text-gold-ink"><Icon className="size-4.5" strokeWidth={1.8} /></span>
                <div>
                  <h3 className="mt-0.5 mb-1 text-[15px] font-semibold">{title}</h3>
                  <p className="text-[13.5px] leading-[1.45] text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[12.5px] text-muted">© {new Date().getFullYear()} DualVel</p>
      </aside>

      <main className="flex items-center justify-center overflow-y-auto rounded-[22px] border border-line bg-surface px-7 py-[clamp(16px,4vh,40px)] [align-items:safe_center] max-sm:px-4.5 max-sm:py-7">
        <div className="w-full max-w-[480px]">
          {view === 'login' && <img src="/logo.png" alt="DualVel — Client Growth = Our Growth" className="mb-[clamp(8px,1.8vh,18px)] block h-[clamp(64px,calc(20vh-12px),200px)] w-auto" />}
          <span className="inline-block rounded-full bg-gold-tint px-3.5 py-1.5 text-[11px] font-bold tracking-[1.2px] text-gold-ink uppercase">Powered by DualVel</span>
          <h2 className="mt-[clamp(8px,1.8vh,16px)] mb-1.5 text-[27px] font-semibold tracking-[-0.5px]">
            {view === 'setup' ? 'Set up your workspace' : 'DualVel CRM'}
          </h2>
          <p className="mb-[clamp(12px,2.8vh,24px)] text-muted">
            {view === 'setup' ? 'This first account becomes the Super Admin.' : 'Welcome back. Sign in to continue to your workspace.'}
          </p>
          {needsSetup && (
            <div className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-soft p-1">
              {[['login', 'Login'], ['setup', 'First-time setup']].map(([key, label]) => (
                <button key={key} type="button" onClick={() => setView(key)}
                  className={cx('rounded-full py-2 font-semibold', view === key ? 'bg-surface text-text shadow-[0_1px_3px_rgba(28,26,20,0.1)]' : 'text-muted hover:text-text')}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {view === 'setup' ? <SetupForm /> : <LoginForm />}
        </div>
      </main>
    </div>
  );
}
