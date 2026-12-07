import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, CircleHelp, Clock3, ExternalLink, X } from 'lucide-react';
import type { FindingState, Readiness, Rejection } from '../../src/engine/types';
import { issueKey, type Rule } from '../../src/domain';
import { isLocal } from './api';

export const readinessLabels: Record<Readiness, string> = {
  READY_FOR_HUMAN_APPROVAL: 'Ready for human approval',
  BLOCKED: 'Release blocked',
  RETEST_REQUIRED: 'Retest required',
  UNKNOWN: 'Readiness unknown',
};

export const stateLabels: Record<FindingState, string> = {
  pass: 'Verified', violation: 'Policy violation', missing: 'Evidence missing', conflict: 'Conflicting evidence',
};

export const rejectionLabels: Record<Rejection, string> = {
  integrity: 'Integrity check failed', artifact: 'Artifact fingerprint mismatch', version: 'Policy, test or dataset version mismatch',
  freshness: 'Evidence outside freshness window', measurement: 'Measurement shape or sample count mismatch',
  duplicate: 'Duplicate execution',
};

const tones = {
  READY_FOR_HUMAN_APPROVAL: 'good', BLOCKED: 'bad', RETEST_REQUIRED: 'warn', UNKNOWN: 'neutral',
  pass: 'good', violation: 'bad', missing: 'warn', conflict: 'bad',
} as const;

export function Badge({ state }: { state: FindingState | Readiness }) {
  const tone = tones[state];
  const Icon = tone === 'good' ? CircleCheck : tone === 'bad' ? CircleAlert : tone === 'warn' ? Clock3 : CircleHelp;
  return <span className={`badge ${tone}`}><Icon size={14} aria-hidden="true" />
    {(readinessLabels as Partial<Record<typeof state, string>>)[state] ?? (stateLabels as Partial<Record<typeof state, string>>)[state]}
  </span>;
}

export function formatMeasurement(value: number | undefined, unit: Rule['unit']) {
  if (value === undefined) return '—';
  return unit === 'ratio'
    ? new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(value)
    : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value)} ${unit}`;
}

export function formatThreshold(rule: Rule) {
  return `${rule.op === 'lte' ? '≤' : '≥'} ${formatMeasurement(rule.threshold, rule.unit)}`;
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function formatDuration(ms: number) {
  return ms < 1 ? `${(ms * 1000).toFixed(1)} µs` : `${ms.toFixed(2)} ms`;
}

export function Panel({ title, subtitle, children, action, className = '' }: {
  title: string; subtitle?: ReactNode; children: ReactNode; action?: ReactNode; className?: string;
}) {
  return <section className={`panel ${className}`}>
    <header className="panel-heading">
      <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      {action}
    </header>
    {children}
  </section>;
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className="modal" aria-labelledby="modal-title" onCancel={onClose}>
    <header><h2 id="modal-title">{title}</h2><button onClick={onClose} className="icon-button" aria-label="Close dialog"><X size={20} /></button></header>
    {children}
  </dialog>;
}

export function Empty({ title, children }: {title: string; children: ReactNode}) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p></div>;
}

export function SourceLink({ reference, source, label }: { reference: string; source: 'Jira' | 'Teamwork Graph'; label?: string }) {
  const [failed, setFailed] = useState(false);
  const pageId = /^ari:cloud:confluence:[0-9a-f-]{36}:page\/(\d{1,24})$/i.exec(reference)?.[1];
  const path = source === 'Jira' && issueKey.safeParse(reference).success ? `/browse/${reference}`
    : source === 'Teamwork Graph' && pageId ? `/wiki/pages/viewpage.action?pageId=${pageId}` : undefined;
  if (!path || isLocal) return <code>{reference}</code>;

  async function open() {
    setFailed(false);
    try {
      const { router } = await import('@forge/bridge');
      await router.open(path!);
    } catch {
      setFailed(true);
    }
  }
  return <div className="source-link">
    <button className="text-button" onClick={() => void open()}>
      {label ?? (source === 'Jira' ? `Open ${reference}` : 'Open policy page')} <ExternalLink size={13} aria-hidden="true" />
    </button>
    {failed && <p role="alert">The source could not open. Check your access and try again.</p>}
  </div>;
}
