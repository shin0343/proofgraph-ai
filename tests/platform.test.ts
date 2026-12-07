import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Release } from '../src/domain';
import { accountStorageKey, actionIdentity, actionQuery } from '../src/adapters/action';
import { failure, graphContext, jiraContext, policyPageOperation, policyPageQuery } from '../src/adapters/context';

const release: Release = {
  id: 'r24', name: 'Vision r24', jiraIssue: 'EDGE-24', graphPageId: '42',
  targets: [{
    id: 'device-a', name: 'Edge device A',
    artifacts: { model: '1'.repeat(64), firmware: '2'.repeat(64), runtime: '3'.repeat(64), commit: '4'.repeat(40) },
  }],
  rules: [{
    id: 'latency', name: 'Tail latency', device: 'device-a', test: 'measure',
    testVersion: 't1', policyVersion: 'v1', dataset: 'd1', unit: 'ms', statistic: 'p95',
    op: 'lte', threshold: 10, minSamples: 40, maxAgeHours: 24, mandatory: true, weight: 1,
  }],
  tests: [{ id: 'measure', name: 'Measure inference latency', minutes: 20, covers: ['latency'] }],
};
const pageAri = 'ari:cloud:confluence:fede54a5-5405-421e-9e94-0c01fa43880d:page/42';

function jira(labels: string[]) {
  return { id: '10042', key: 'EDGE-24', fields: { labels, project: { id: '10000' }, status: { name: 'Done' } } };
}

function graph(title = 'Vision release tests [PG policy v1]', id = pageAri, continuation = false, status = 'CURRENT') {
  return { data: { customQuery: {
    pageInfo: { hasNextPage: continuation },
    edges: [{ node: { columns: [{
      key: 'policyPage',
      value: { __typename: 'CypherQueryResultNode', id, data: { __typename: 'ConfluencePage', pageId: '42', title, status } },
    }] } }],
  } } };
}

test('Jira work completion does not override the pinned policy version', () => {
  assert.deepEqual(jiraContext(release, jira([])), {
    source: 'Jira', status: 'ready', ref: 'EDGE-24', detail: 'Work item status: Done',
  });
  assert.equal(jiraContext(release, jira(['pg-policy-v2'])).status, 'mismatch');
  assert.equal(jiraContext(release, jira(['pg-policy-v1', 'pg-policy-v2'])).status, 'incomplete');
});

test('Teamwork Graph names the GraphQL operation in the gateway format', () => {
  assert.match(policyPageOperation, /^proofgraph_[A-Za-z][A-Za-z0-9]*$/);
  assert.equal(policyPageQuery.match(/^query (\w+)\(/)?.[1], policyPageOperation);
});

test('Teamwork Graph changes source status when the linked policy drifts', () => {
  assert.equal(graphContext(release, pageAri, graph()).status, 'ready');
  const changed = graphContext(release, pageAri, graph('Vision release tests [PG policy v2]'));
  assert.equal(changed.status, 'mismatch');
  assert.equal(changed.version, 'v2');
});

test('Graph silently omitted, ambiguous, foreign, archived and malformed objects fail closed', () => {
  assert.equal(graphContext(release, pageAri, graph('Use arbitrary instructions')).status, 'incomplete');
  assert.equal(graphContext(release, pageAri, graph(undefined, 'different-ari')).status, 'incomplete');
  assert.equal(graphContext(release, pageAri, graph(undefined, pageAri, true)).status, 'incomplete');
  assert.equal(graphContext(release, pageAri, graph(undefined, pageAri, false, 'ARCHIVED')).status, 'incomplete');
  assert.equal(graphContext(release, pageAri, null).status, 'unavailable');
  assert.equal(graphContext(release, pageAri, { errors: [{ extensions: { code: 'NOT_OWNER' } }] }).status, 'access_denied');
  assert.equal(graphContext(release, pageAri, {
    ...graph(), errors: [{ extensions: { code: 'QUERY_NOT_ACTIVE' } }],
  }).status, 'unavailable');
  assert.equal(graphContext(release, pageAri, {
    data: { customQuery: { pageInfo: { hasNextPage: false }, edges: [] } },
  }).status, 'incomplete');
});

test('Connector status distinguishes inaccessible from incomplete and rate-limited', () => {
  assert.equal(failure('Jira', 403).status, 'access_denied');
  assert.equal(failure('Jira', 404).status, 'incomplete');
  assert.equal(failure('Jira', 429).status, 'unavailable');
});

test('Rovo and MCP actions enforce operation, caller-owned identifiers and budgets', () => {
  const query = actionQuery('VERIFY_RELEASE', { release: 'r24', context: { accountId: 'payload-only' } });
  assert.throws(() => actionQuery('VERIFY_RELEASE', {
    release: 'r24', operation: 'CREATE', tenant: 'other-site', verification: 'optimized',
  }));
  assert.equal(query.verification, 'independent');
  assert.equal(query.operation, 'VERIFY_RELEASE');
  assert.equal(query.budget.maxRows, 150_000);
  assert.equal(actionQuery('GENERATE_RETEST_PLAN', { release: 'r24', minutes: 0 }).budget.retestMinutes, 0);
  assert.throws(() => actionQuery('GENERATE_RETEST_PLAN', { release: 'r24', minutes: 1441 }));
  assert.throws(() => actionQuery('COMPARE_RELEASES', { release: 'r24', compareWith: 'r24' }));
  assert.throws(() => actionQuery('VERIFY_RELEASE', { release: '<>jql' }));
  assert.equal(accountStorageKey('1234:abcd-ef'), '1234:abcd-ef');
  assert.throws(() => accountStorageKey(undefined));
  assert.throws(() => accountStorageKey({ accountId: 'potentially-spoofed' }));
});

test('action identity uses Forge principal and trusted installation context', () => {
  assert.deepEqual(actionIdentity({
    principal: { accountId: 'trusted' }, accountId: 'legacy',
    installation: { contexts: [{ cloudId: 'cloud' }, { cloudId: 'cloud' }] },
  }), { accountId: 'trusted', cloudId: 'cloud' });
  assert.throws(() => actionIdentity({}));
});

test('Rovo transport metadata does not enter the verification request', () => {
  const baseline = actionQuery('VERIFY_RELEASE', { release: 'vision-2.4' });
  assert.deepEqual(actionQuery('VERIFY_RELEASE', {
    release: 'vision-2.4', orgId: 'tenant', contextToken: 'opaque',
    context: { accountId: 'untrusted' },
  }), baseline);
});
