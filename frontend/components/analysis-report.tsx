'use client';

import type { AnalysisDetail, ProjectUnderstandingReport } from '@promoai/shared';
import { Badge, StatusPill } from './badge';
import { Alert } from './alert';
import { formatDate, formatRelativeTime } from '@/lib/cn';

const CONFIDENCE_TONE = {
  high: 'success',
  medium: 'warning',
  low: 'neutral',
} as const;

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="panel p-5">
      <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-ink-faint">
        {title}
      </h3>
      <div className="mt-3 text-sm text-ink">{children}</div>
    </div>
  );
}

function Bullets({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="text-ink-faint">{empty}</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-ink-muted">
      {items.map((item, index) => (
        <li key={`${index}-${item.slice(0, 24)}`}>{item}</li>
      ))}
    </ul>
  );
}

/** Render a completed understanding report. Only ever called with a real report. */
export function AnalysisReport({ report }: { report: ProjectUnderstandingReport }) {
  return (
    <div className="space-y-4">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={CONFIDENCE_TONE[report.confidence]}>{report.confidence} confidence</Badge>
          <Badge>{report.model}</Badge>
          <span className="text-xs text-ink-faint">
            Generated {formatDate(report.generatedAt)} · {formatRelativeTime(report.generatedAt)}
          </span>
        </div>
        <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-ink">{report.summary}</p>
        {report.purpose ? (
          <p className="mt-3 text-sm text-ink-muted">
            <span className="font-medium text-ink">Purpose: </span>
            {report.purpose}
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Target audience">
          <Bullets items={report.targetAudience} empty="No audience identified in the sources." />
        </Section>
        <Section title="Technologies">
          <div className="flex flex-wrap gap-1.5">
            {report.technologies.length === 0 ? (
              <span className="text-ink-faint">No technologies identified.</span>
            ) : (
              report.technologies.map((tech) => (
                <Badge key={tech} tone="primary">
                  {tech}
                </Badge>
              ))
            )}
          </div>
        </Section>
      </div>

      <Section title="Features">
        {report.features.length === 0 ? (
          <p className="text-ink-faint">No features could be evidenced from the sources.</p>
        ) : (
          <ul className="space-y-3">
            {report.features.map((feature) => (
              <li key={feature.name} className="rounded-lg border border-surface-border p-3">
                <p className="font-medium text-ink">{feature.name}</p>
                <p className="mt-1 text-ink-muted">{feature.description}</p>
                {feature.evidence.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-l-2 border-primary-500/40 pl-3 text-xs text-ink-faint">
                    {feature.evidence.map((quote, index) => (
                      <li key={`${index}-${quote.slice(0, 20)}`} className="italic">
                        “{quote}”
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-warning">
                    No quoted evidence — treat this feature as unverified.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Main benefits">
          <Bullets items={report.mainBenefits} empty="None stated in the sources." />
        </Section>
        <Section title="Technical capabilities">
          <Bullets items={report.technicalCapabilities} empty="None stated in the sources." />
        </Section>
      </div>

      <Section title="Architecture">
        <p className="whitespace-pre-line text-ink-muted">
          {report.architecture || 'No architecture description was produced.'}
        </p>
      </Section>

      {report.unverifiedClaims.length > 0 ? (
        <Alert tone="warning" title="Unverified claims — do not publish as fact">
          <ul className="list-disc space-y-1 pl-5">
            {report.unverifiedClaims.map((claim, index) => (
              <li key={`${index}-${claim.slice(0, 20)}`}>{claim}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
    </div>
  );
}

/** Header row + body for one analysis attempt, whatever its outcome. */
export function AnalysisCard({ analysis }: { analysis: AnalysisDetail }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={analysis.status} />
        <Badge>{analysis.sourceType}</Badge>
        {analysis.provider ? <Badge>{analysis.provider}</Badge> : null}
        <span className="text-xs text-ink-faint">
          Started {formatRelativeTime(analysis.startedAt ?? analysis.createdAt)}
          {analysis.completedAt ? ` · finished ${formatRelativeTime(analysis.completedAt)}` : ''}
        </span>
      </div>

      {analysis.status === 'COMPLETED' && analysis.report ? (
        <AnalysisReport report={analysis.report} />
      ) : analysis.status === 'FAILED' || analysis.status === 'NOT_CONFIGURED' ? (
        <Alert
          tone={analysis.status === 'NOT_CONFIGURED' ? 'warning' : 'danger'}
          title={
            analysis.status === 'NOT_CONFIGURED'
              ? 'Analysis could not run — nothing was produced'
              : 'Analysis failed — nothing was produced'
          }
        >
          {analysis.errorMessage ?? 'No reason was recorded.'}
        </Alert>
      ) : (
        <Alert tone="info" title="Analysis recorded without a report">
          This attempt did not produce a report. No content is shown rather than inventing one.
        </Alert>
      )}

      {analysis.warnings.length > 0 ? (
        <div className="rounded-xl border border-surface-border bg-canvas-raised/60 p-4 text-xs text-ink-muted">
          <p className="mb-1 font-medium text-ink">Warnings from this run</p>
          <ul className="list-disc space-y-1 pl-5">
            {analysis.warnings.map((warning, index) => (
              <li key={`${index}-${warning.slice(0, 24)}`}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
