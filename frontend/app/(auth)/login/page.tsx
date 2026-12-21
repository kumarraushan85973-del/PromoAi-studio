'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { loginSchema } from '@promoai/shared';
import { useAuth } from '@/lib/auth-context';
import { Input } from '@/components/input';
import { Alert } from '@/components/alert';
import { Spinner } from '@/components/feedback';
import { ApiClientError } from '@/lib/api';
import { ArrowRightIcon } from '@/components/icons';

type FieldErrors = Record<string, string>;

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        errors[String(issue.path[0] ?? 'form')] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }

    setBusy(true);
    try {
      await login(parsed.data);
      router.replace('/dashboard');
    } catch (error) {
      if (error instanceof ApiClientError) {
        setFormError(error.message);
        if (error.details?.length) {
          setFieldErrors(Object.fromEntries(error.details.map((detail) => [detail.path, detail.message])));
        }
      } else {
        setFormError('Unable to sign in. Please try again.');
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
      <h1 className="font-display text-2xl font-bold tracking-tight">Welcome back</h1>
      <p className="mt-1.5 text-sm text-ink-muted">Sign in to continue building your promo videos.</p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
        <AnimatePresence>
          {formError ? (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <Alert tone="danger" title="Sign-in failed">
                {formError}
              </Alert>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />

        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="••••••••••"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
          required
        />

        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? 'Signing in…' : 'Sign in'}
          {!busy ? <ArrowRightIcon size={16} /> : null}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        No account yet?{' '}
        <Link href="/register" className="font-medium text-primary-300 hover:text-primary-200">
          Create one
        </Link>
      </p>
    </motion.div>
  );
}
