import type { DecisionRecord, State } from '../../src/application/service';
import type { Evidence, Query, Release, Workspace } from '../../src/domain';

export interface ViewState {
  source: State['source'] | null;
  releases: Release[];
  audit: DecisionRecord[];
  evidenceCount: number;
}
export interface TaskPreview {
  available: boolean;
  reason?: string;
  release: string;
  tests: Release['tests'];
}
interface Actions {
  hydrate: { input: undefined; output: ViewState };
  loadDemo: { input: undefined; output: ViewState };
  verify: { input: Query; output: DecisionRecord };
  importWorkspace: { input: { workspace: Workspace }; output: ViewState };
  importEvidence: { input: { evidence: Evidence[] }; output: ViewState };
  applyDemoCorrection: { input: { release: string }; output: ViewState };
  exportWorkspace: { input: undefined; output: Workspace };
  reset: { input: undefined; output: ViewState };
  approveDecision: { input: { decisionId: string }; output: DecisionRecord };
  previewTasks: { input: { decisionId: string }; output: TaskPreview };
  createTasks: { input: { decisionId: string; confirm: true }; output: { issueKeys: string[] } };
}

export const isLocal = import.meta.env.DEV && window.parent === window;
const local = isLocal ? import('../../src/application/local').then(module => module.createLocalService()) : null;

export async function call<Key extends keyof Actions>(
  action: Key,
  input: Actions[Key]['input'],
): Promise<Actions[Key]['output']> {
  if (local) return await (await local).call(action, input) as Actions[Key]['output'];
  const { invoke } = await import('@forge/bridge');
  return await invoke(action, input ?? {}) as Actions[Key]['output'];
}
