import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Button, Card, ErrorNote, Field, PageHead } from '../components/ui';
import { useFeedback } from '../components/ui/feedback';
import { PasswordInput, PasswordRules } from '../components/ui/PasswordField';
import { useAuth } from '../lib/auth';
import { strongPassword } from '../lib/forms';

const schema = z
  .object({
    current_password: z.string().min(1, 'Enter your current password.'),
    new_password: strongPassword,
    confirm_password: z.string(),
  })
  .refine((v) => v.new_password === v.confirm_password, { message: 'Passwords do not match.', path: ['confirm_password'] })
  .refine((v) => v.new_password !== v.current_password, { message: 'Choose a different password.', path: ['new_password'] });

export default function ChangePassword({ forced = false }) {
  const { changePassword, logout } = useAuth();
  const toast = useFeedback();
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState, watch } = useForm({ resolver: zodResolver(schema) });

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await changePassword(values);
      toast.ok('Password updated. Other devices have been signed out.');
      if (!forced) navigate('/');
    } catch (err) {
      setError(err);
    }
  });

  const form = (
    <Card className="max-w-[460px]">
      <form onSubmit={submit} className="grid gap-3.5" noValidate>
        <Field label="Current password" error={formState.errors.current_password}>
          {(id) => <PasswordInput id={id} autoComplete="current-password" {...register('current_password')} />}
        </Field>
        <Field label="New password" error={formState.errors.new_password}>
          {(id) => <PasswordInput id={id} autoComplete="new-password" {...register('new_password')} />}
        </Field>
        <PasswordRules value={watch('new_password')} />
        <Field label="Re-enter new password" error={formState.errors.confirm_password}>
          {(id) => <PasswordInput id={id} autoComplete="new-password" {...register('confirm_password')} />}
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" variant="gold" size="lg" loading={formState.isSubmitting}>Save password</Button>
      </form>
    </Card>
  );

  if (!forced) {
    return (
      <>
        <PageHead title="Change password" subtitle="Pick something only you know. Your other devices will be signed out." />
        {form}
      </>
    );
  }
  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="grid w-full max-w-[460px] gap-5">
        <div>
          <img src="/logo-mark.png" alt="" className="mb-4 w-10" />
          <h1 className="text-[25px] font-semibold tracking-[-0.5px]">Set your password</h1>
          <p className="muted mt-1">Your account was created by an admin. Choose your own password to continue.</p>
        </div>
        {form}
        <button type="button" className="text-[13px] font-semibold text-gold-ink underline" onClick={logout}>Sign out</button>
      </div>
    </div>
  );
}
