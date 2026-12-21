'use client';

import { useRef, useState } from 'react';
import type { UploadedFileSummary } from '@promoai/shared';
import { apiFetch, apiUpload, ApiClientError } from '@/lib/api';
import { Alert } from './alert';
import { Badge } from './badge';
import { Spinner } from './feedback';
import { DocumentIcon, UploadIcon, XIcon } from './icons';
import { formatDate } from '@/lib/cn';

/** Extensions the backend accepts; surfaced so the picker cannot offer more. */
const ACCEPT = '.pdf,.docx,.md,.markdown,.txt,.zip';

export function UploadPanel({
  projectId,
  files,
  disabled,
  disabledReason,
  onChanged,
}: {
  projectId: string;
  files: UploadedFileSummary[];
  disabled: boolean;
  disabledReason: string;
  /** Called after a file is added or removed so the parent can refetch the project. */
  onChanged: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    setBusy(true);
    try {
      await apiUpload<UploadedFileSummary>(`/projects/${projectId}/files`, file);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The upload failed.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleRemove(fileId: string) {
    setError(null);
    setRemovingId(fileId);
    try {
      await apiFetch<void>(`/projects/${projectId}/files/${fileId}`, { method: 'DELETE' });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not remove the file.');
    } finally {
      setRemovingId(null);
    }
  }

  if (disabled) {
    return (
      <div className="rounded-xl border border-surface-border bg-canvas-raised/60 p-4 text-sm text-ink-muted">
        {disabledReason}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error ? (
        <Alert tone="danger" title="Upload problem">
          {error}
        </Alert>
      ) : null}

      <label
        className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center transition-colors hover:border-primary-500/50"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files?.[0];
          if (file && !busy) void handleFile(file);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleFile(file);
          }}
        />
        {busy ? <Spinner size={20} /> : <UploadIcon size={20} className="text-ink-faint" />}
        <span className="text-sm text-ink">{busy ? 'Uploading…' : 'Choose a file or drop it here'}</span>
        <span className="text-xs text-ink-faint">
          PDF, DOCX, Markdown, plain text or ZIP · the bytes are stored as-is
        </span>
      </label>

      {files.length > 0 ? (
        <ul className="panel divide-y divide-surface-border">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-3 px-5 py-3.5">
              <DocumentIcon size={16} className="shrink-0 text-ink-faint" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink">{file.originalName}</p>
                <p className="text-xs text-ink-faint">
                  {file.sourceType} · {(file.sizeBytes / 1024).toFixed(0)} KB ·{' '}
                  {formatDate(file.createdAt)}
                </p>
              </div>
              <Badge>{file.mimeType.split('/').pop()}</Badge>
              <button
                type="button"
                className="rounded-lg p-1.5 text-ink-faint hover:bg-surface-hover hover:text-danger"
                aria-label={`Remove ${file.originalName}`}
                disabled={removingId === file.id}
                onClick={() => void handleRemove(file.id)}
              >
                {removingId === file.id ? <Spinner size={14} /> : <XIcon size={14} />}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
