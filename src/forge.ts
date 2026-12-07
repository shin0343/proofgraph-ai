import Resolver from '@forge/resolver';
import { createService, type DecisionRecord } from './application/service';
import { actionIdentity, actionQuery, actionReadout, type ActionInvocationContext } from './adapters/action';
import { forgePorts, withWorkspaceLease } from './adapters/forge-ports';

const resolver = new Resolver();
const uiMethods = [
  'hydrate', 'loadDemo', 'verify', 'importWorkspace', 'importEvidence', 'exportWorkspace', 'reset',
  'approveDecision', 'previewTasks', 'createTasks', 'applyDemoCorrection',
];

const readsWithoutAudit = new Set(['hydrate', 'exportWorkspace', 'previewTasks']);
for (const method of uiMethods) {
  resolver.define(method, ({ payload, context }) => {
    const call = () => createService(forgePorts(context)).call(method, payload);
    return readsWithoutAudit.has(method) ? call() : withWorkspaceLease(context.accountId, call);
  });
}
export const handler = resolver.getDefinitions();

type InvocationContext = ActionInvocationContext;

async function runAction(operation: Parameters<typeof actionQuery>[0], payload: unknown, context: InvocationContext) {
  const service = createService(forgePorts(actionIdentity(context), true));
  const decision = await service.call('verify', actionQuery(operation, payload)) as DecisionRecord;
  return actionReadout(decision);
}

export function verifyRelease(payload: unknown, context: InvocationContext) {
  return runAction('VERIFY_RELEASE', payload, context);
}

export function generateRetestPlan(payload: unknown, context: InvocationContext) {
  return runAction('GENERATE_RETEST_PLAN', payload, context);
}

export function compareReleaseEvidence(payload: unknown, context: InvocationContext) {
  return runAction('COMPARE_RELEASES', payload, context);
}
