'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { registerSchema } from '@promoai/shared';
import { useAuth } from '@/lib/auth-context';
import { Input } from '@/components/input';
import { Alert } from '@/components/alert';
import { Spinner } from '@/components/feedback';
import { ApiClientError } from '@/lib/api';
import { ArrowRightIcon } from '@/components/icons';

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(key: keyof typeof form) {
    return (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((previous) => ({ ...previous, [key]: event.target.value }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        errors[String(issue.path[0] ?? 'form')] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }

    setBusy(true);
    try {
      await register(parsed.data);
      router.replace('/dashboard');
    } catch (error) {
      if (error instanceof ApiClientError) {
        setFormError(error.message);
        if (error.details?.length) {
          setFieldErrors(Object.fromEntries(error.details.map((detail) => [detail.path, detail.message])));
        }
      } else {
        setFormError('Unable to create your account. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="panel p-8"
    >
      <h1 className="font-display text-2xl font-bold tracking-tight">Create your workspace</h1>
      <p className="mt-1.5 text-sm text-ink-muted">Start turning your projects into promo videos.</p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
        {formError ? (
          <Alert tone="danger" title="Could not create account">
            {formError}
          </Alert>
        ) : null}

        <Input
          label="Full name"
          name="name"
          autoComplete="name"
          placeholder="Ada Lovelace"
          value={form.name}
          onChange={update('name')}
          error={fieldErrors.name}
          required
        />
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={form.email}
          onChange={update('email')}
          error={fieldErrors.email}
          required
        />
        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="••••••••••"
          value={form.password}
          onChange={update('password')}
          error={fieldErrors.password}
          hint="At least 10 characters with an uppercase letter, a lowercase letter and a number."
          required
        />

        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? 'Creating account…' : 'Create account'}
          {!busy ? <ArrowRightIcon size={16} /> : null}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        Already registered?{' '}
        <Link href="/login" className="font-medium text-primary-300 hover:text-primary-200">
          Sign in
        </Link>
      </p>
    </motion.div>
  );
}
