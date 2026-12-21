'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createProjectSchema } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { PageHeader } from '@/components/dashboard-shell';
import { Input, Select, Textarea } from '@/components/input';
import { Alert } from '@/components/alert';
import { Spinner } from '@/components/feedback';
import { CapabilityGate } from '@/components/capability-gate';
import { useCapabilities } from '@/lib/hooks';
import { ArrowRightIcon, UploadIcon } from '@/components/icons';
import type { ProjectSummary } from '@promoai/shared';

const SOURCE_OPTIONS = [
  { value: 'DESCRIPTION', label: 'Direct description' },
  { value: 'GITHUB', label: 'GitHub repository' },
  { value: 'PDF', label: 'PDF documentation' },
  { value: 'DOCX', label: 'Word document' },
  { value: 'MARKDOWN', label: 'Markdown / text' },
  { value: 'ZIP', label: 'ZIP archive' },
];

export default function NewProjectPage() {
  const router = useRouter();
  const capabilities = useCapabilities();
  const [form, setForm] = useState({ name: '', description: '', sourceType: 'DESCRIPTION' });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ingestionReady =
    capabilities.data?.capabilities.documentAnalysis?.available ||
    capabilities.data?.capabilities.githubAnalysis?.available;
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const payload = {
      name: form.name,
      description: form.description.trim() ? form.description : undefined,
      sourceType: form.sourceType as 'DESCRIPTION' | 'GITHUB',
    };

    const parsed = createProjectSchema.safeParse(payload);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? 'form')] = issue.message;
      setFieldErrors(errors);
      return;
    }

    setBusy(true);
    try {
      const project = await apiFetch<ProjectSummary>('/projects', { method: 'POST', body: parsed.data });
      router.push(`/dashboard/projects/${project.id}`);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setFormError(error.message);
        if (error.details?.length) {
          setFieldErrors(Object.fromEntries(error.details.map((detail) => [detail.path, detail.message])));
        }
      } else {
        setFormError('Could not create the project.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Create project"
        description="Give the project a name and describe what it does. You can upload documentation or analyse a repository once it exists."
      />

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {formError ? (
          <Alert tone="danger" title="Could not create project">
            {formError}
          </Alert>
        ) : null}

        <div className="panel space-y-5 p-6">
          <Input
            label="Project name"
            name="name"
            placeholder="Invoice Automation SaaS"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            error={fieldErrors.name}
            required
          />

          <Textarea
            label="Description (optional)"
            name="description"
            placeholder="What does the product do? Who is it for? What problem does it solve?"
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            error={fieldErrors.description}
            hint="This text feeds the analysis engine directly, so make it specific."
          />

          <Select
            label="Primary input source"
            name="sourceType"
            options={SOURCE_OPTIONS}
            value={form.sourceType}
            onChange={(event) => setForm({ ...form, sourceType: event.target.value })}
            hint="Records how you intend to supply the project. You can upload a file on the project page."
          />
        </div>

        <CapabilityGate
          available={Boolean(ingestionReady)}
          reason="Document extraction and repository analysis are unavailable in this build."
        />

        <div className="flex items-center justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={() => router.back()} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? <Spinner /> : <UploadIcon size={16} />}
            {busy ? 'Creating…' : 'Create project'}
            {!busy ? <ArrowRightIcon size={16} /> : null}
          </button>
        </div>
      </form>
    </div>
  );
}
