import type { Evidence, Rule } from '../domain';

export type ContextStatus = 'ready' | 'access_denied' | 'unavailable' | 'incomplete' | 'mismatch';
export interface ReleaseContext {
  status: ContextStatus;
  source: 'Jira' | 'Teamwork Graph';
  detail: string;
  ref?: string;
  version?: string;
}
export type FindingState = 'pass' | 'violation' | 'missing' | 'conflict';
export type Readiness = 'READY_FOR_HUMAN_APPROVAL' | 'BLOCKED' | 'RETEST_REQUIRED' | 'UNKNOWN';
export type Rejection = 'integrity' | 'artifact' | 'version' | 'freshness' | 'measurement' | 'duplicate';
export interface Finding {
  requirement: string;
  device: string;
  name: string;
  state: FindingState;
  mandatory: boolean;
  rule: Rule;
  value?: number;
  evidence: string[];
  rejected: { id: string; reason: Rejection }[];
}
export type GetCandidates = (rule: Rule) => readonly Evidence[];
