import { z } from 'zod';
import { id, queryPlan } from '../domain';
import type { DecisionRecord } from '../application/service';

// Forge adds transport metadata to Rovo actions. Authorization uses only the
// separate runtime argument; none of these payload fields are used downstream.
const baseInput = z.strictObject({
  release: id,
  context: z.unknown().optional(),
  orgId: z.unknown().optional(),
  contextToken: z.unknown().optional(),
});
const inputs = {
  VERIFY_RELEASE: baseInput,
  GENERATE_RETEST_PLAN: baseInput.extend({ minutes: z.int().min(0).max(1440) }),
  COMPARE_RELEASES: baseInput.extend({ compareWith: id }),
};

export function actionQuery(operation: keyof typeof inputs, payload: unknown) {
  const request = inputs[operation].parse(payload);
  return queryPlan.parse({
    operation, release: request.release,
    compareWith: 'compareWith' in request ? request.compareWith : undefined,
    verification: 'independent',
    budget: { maxRows: 150_000, retestMinutes: 'minutes' in request ? request.minutes : 60 },
  });
}

export function accountStorageKey(accountId: unknown): string {
  return z.string().regex(/^[A-Za-z0-9:-]{1,128}$/).parse(accountId);
}

export interface ActionInvocationContext {
  principal?: { accountId?: unknown };
  accountId?: unknown;
  cloudId?: unknown;
  installation?: { contexts?: { cloudId?: string }[] };
}

export function actionIdentity(context: ActionInvocationContext) {
  const cloudIds = new Set(context.installation?.contexts?.flatMap(item => item.cloudId ? [item.cloudId] : []));
  return {
    accountId: accountStorageKey(context.principal?.accountId ?? context.accountId),
    cloudId: cloudIds.size === 1 ? [...cloudIds][0] : context.cloudId,
  };
}


export function actionReadout(decision: DecisionRecord) {
  return {
    id: decision.id, release: decision.release, at: decision.at, snapshot: decision.snapshot,
    source: decision.source, readiness: decision.readiness, verification: decision.verification,
    budgeted: decision.budgeted, impact: decision.impact,
    context: decision.context.map(({ source, status, ref, version }) => ({ source, status, ref, version })),
    findings: decision.findings.map(({ requirement, device, mandatory, state, value, evidence, rejected }) =>
      ({ requirement, device, mandatory, state, value, evidence, rejected })),
    retest: decision.retest && {
      minutes: decision.retest.minutes, mandatoryCovered: decision.retest.mandatoryCovered,
      tests: decision.retest.tests.map(({ id, minutes, covers }) => ({ id, minutes, covers })),
    },
  };
}
