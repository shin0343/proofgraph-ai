import api, { getAppContext, route } from '@forge/api';
import { Filter, FilterConditions, kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { digest, type Release } from '../domain';
import type { Ports, State } from '../application/service';
import type { ReleaseContext } from '../engine/types';
import { accountStorageKey } from './action';
import { failure, graphContext, jiraContext, jiraIssueResult, policyPageOperation, policyPageQuery } from './context';

const acceptJson = { Accept: 'application/json' };
const jsonHeaders = { ...acceptJson, 'Content-Type': 'application/json' };
const UUID = z.uuid();
const issueTypePage = z.object({
  issueTypes: z.array(z.object({ id: z.string().regex(/^\d+$/), name: z.string(), subtask: z.boolean() })),
  total: z.number().int().nonnegative(),
});
const taskResponse = z.object({ key: z.string().regex(/^[A-Z][A-Z0-9_]*-\d+$/) });
const taskLabel = z.string().regex(/^pg-retest-[a-f0-9]{36}$/);
const taskSearch = z.object({
  isLast: z.boolean(),
  issues: z.array(taskResponse.extend({ fields: z.object({ labels: z.array(z.string()) }) })).max(2),
});

async function readJira(issue: string, signal?: AbortSignal) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issue}?fields=project,status,labels`, { headers: acceptJson, signal }
  );
  if (!response.ok) return { response };
  return { response, issue: jiraIssueResult.parse(await response.json()) };
}

async function withinReadBudget<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Source read exceeded its time budget.'));
        controller.abort();
      }, 4_500);
    });
    return await Promise.race([operation(controller.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}

function trustedCloudId(provided: unknown): string | undefined {
  const fromContext = UUID.safeParse(provided);
  if (fromContext.success) return fromContext.data;
  const cloudIds = new Set(getAppContext().installation?.contexts.flatMap(context => {
    const cloud = UUID.safeParse(context.cloudId);
    return cloud.success ? [cloud.data] : [];
  }));
  return cloudIds.size === 1 ? cloudIds.values().next().value : undefined;
}

async function readReleaseContext(release: Release, cloudId: unknown): Promise<ReleaseContext[]> {
  if (!release.jiraIssue) return [];
  const available: ReleaseContext[] = [];
  let issue: z.infer<typeof jiraIssueResult> | undefined;
  try {
    const result = await withinReadBudget(signal => readJira(release.jiraIssue!, signal));
    issue = result.issue;
    available.push(issue ? jiraContext(release, issue) : failure('Jira', result.response.status));
  } catch {
    available.push(failure('Jira'));
  }
  if (!release.graphPageId || !issue) return available;

  const queryKey = UUID.safeParse(process.env.PG_POLICY_QUERY_KEY);
  const cloud = trustedCloudId(cloudId);
  if (!queryKey.success || !cloud) return [...available, {
    source: 'Teamwork Graph', status: 'unavailable',
    detail: 'A configured persisted query and a Jira site context are required for this policy link.',
  }];
  const jiraAri = 'ari:cloud:jira:' + cloud + ':issue/' + issue.id;
  const pageAri = 'ari:cloud:confluence:' + cloud + ':page/' + release.graphPageId;
  try {
    const context = await withinReadBudget(async () => {
      const result = await api.asUser().requestTeamworkGraph(policyPageQuery, {
        queryKey: queryKey.data, queryParams: { jiraAri, pageAri },
      }, policyPageOperation);
      return result.ok ? graphContext(release, pageAri, await result.json()) : failure('Teamwork Graph', result.status);
    });
    return [...available, context];
  } catch {
    return [...available, failure('Teamwork Graph')];
  }
}

async function createRetestTask({ release, test, label }: Parameters<Ports['createTask']>[0]) {
  if (!release.jiraIssue) throw new Error('Connect a Jira release work item before creating tasks.');
  const safeLabel = taskLabel.parse(label);
  const claim = taskClaimKey(safeLabel);
  const { projectId, issue, typeId } = await withinReadBudget(async signal => {
    const { issue } = await readJira(release.jiraIssue!, signal);
    if (!issue) throw new Error('The release work item is not accessible.');
    const projectId = issue.fields.project.id;
    const types = await api.asUser().requestJira(
      route`/rest/api/3/issue/createmeta/${projectId}/issuetypes?maxResults=50`, { headers: acceptJson, signal }
    );
    if (!types.ok) throw new Error('The current account could not read creatable Jira work types.');
    const choices = issueTypePage.parse(await types.json());
    const tasks = choices.issueTypes.filter(type => type.name === 'Task' && !type.subtask);
    if (tasks.length !== 1 || choices.total > choices.issueTypes.length) {
      throw new Error('This Jira project must offer one standard Task type within its first 50 creatable types.');
    }
    return { projectId, issue, typeId: tasks[0].id };
  }).catch(async error => {
    await kvs.delete(claim);
    throw error;
  });

  const lines = [
    'Release work item: ' + issue.key,
    'ProofGraph release: ' + release.id,
    'Test: ' + test.id,
    'Requirement IDs: ' + test.covers.join(', '),
    'Estimated runtime: ' + test.minutes + ' minutes.',
    'Attach the resulting versioned evidence to the release workspace and rerun verification.',
  ];
  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({
      fields: {
        project: { id: projectId },
        issuetype: { id: typeId },
        summary: ('ProofGraph retest: ' + test.name + ' [' + issue.key + ']').slice(0, 255),
        labels: ['proofgraph-retest', safeLabel],
        description: {
          type: 'doc', version: 1,
          content: lines.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
        },
      },
    }),
  });
  if (!response.ok) {
    if ([400, 401, 403, 404, 422].includes(response.status)) await kvs.delete(claim);
    throw new Error('Jira rejected the task request. Check the project Task fields and permissions.');
  }
  const key = taskResponse.parse(await response.json()).key;
  await kvs.set(claim, { claimed: true, key });
  return key;
}

function taskClaimKey(label: string): string {
  return 'pg-write-v1:' + digest(label);
}

async function recoverTask({ release, label }: Parameters<NonNullable<Ports['recoverTask']>>[0]) {
  if (!release.jiraIssue) return undefined;
  const safeLabel = taskLabel.parse(label);
  return withinReadBudget(async signal => {
    const { issue } = await readJira(release.jiraIssue!, signal);
    if (!issue) return undefined;
    const prior = await kvs.get<{ key?: string }>(taskClaimKey(safeLabel));
    if (prior?.key) {
      const priorIssue = (await readJira(taskResponse.parse(prior).key, signal)).issue;
      if (priorIssue?.fields.project.id === issue.fields.project.id && priorIssue.fields.labels.includes(safeLabel)
          && priorIssue.fields.labels.includes('proofgraph-retest')) return priorIssue.key;
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST', headers: jsonHeaders, signal,
      body: JSON.stringify({
        jql: 'project = ' + issue.fields.project.id + ' AND labels = "' + safeLabel + '"',
        fields: ['labels'], maxResults: 2,
      }),
    });
    if (!response.ok) return undefined;
    const result = taskSearch.safeParse(await response.json());
    if (!result.success || !result.data.isLast || result.data.issues.length !== 1) return undefined;
    const found = result.data.issues[0];
    if (!found.fields.labels.includes(safeLabel) || !found.fields.labels.includes('proofgraph-retest')) return undefined;
    return found.key;
  });
}

const leaseEntity = 'workspace-lease';
const leaseDurationMs = 75_000;

export async function withWorkspaceLease<T>(accountId: unknown, operation: () => Promise<T>): Promise<T> {
  const key = digest(accountStorageKey(accountId));
  const owner = randomUUID();
  const now = Date.now();
  const value = { owner, expiresAt: now + leaseDurationMs };
  const leases = kvs.entity<{ owner: string; expiresAt: number }>(leaseEntity);
  try {
    await leases.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (error) {
    const current = await leases.get(key);
    if (!current) throw error;
    if (current.owner !== owner) {
      if (current.expiresAt > Date.now()) throw new Error('The workspace is busy. Try again in a moment.');
      try {
        await kvs.transact().set(key, value, {
          entityName: leaseEntity,
          conditions: new Filter<typeof value>().and('owner', FilterConditions.equalTo(current.owner))
            .and('expiresAt', FilterConditions.lessThanEqualTo(Date.now())),
        }).execute();
      } catch {
        throw new Error('The workspace is busy. Try again in a moment.');
      }
    }
  }
  try {
    return await operation();
  } finally {
    try {
      await kvs.transact().delete(key, {
        entityName: leaseEntity,
        conditions: new Filter<typeof value>().and('owner', FilterConditions.equalTo(owner)),
      }).execute();
    } catch {
      // A failed cleanup expires within the bounded lease.
    }
  }
}

export function forgePorts(context: { accountId?: unknown; cloudId?: unknown }, readOnly = false): Ports {
  const user = accountStorageKey(context.accountId);
  const key = 'pg-workspace-v1:' + digest(user);
  return {
    readOnly,
    load: () => kvs.get<State>(key),
    async save(state) {
      if (Buffer.byteLength(JSON.stringify(state), 'utf8') > 230 * 1024)
        throw new Error('The workspace exceeds its storage limit. Export and remove old evidence, then retry.');
      await kvs.set(key, state);
    },
    clear: () => kvs.delete(key),
    context: release => readReleaseContext(release, context.cloudId),
    async claim(task) {
      const claim = taskClaimKey(taskLabel.parse(task));
      try {
        await kvs.set(claim, { claimed: true }, { keyPolicy: 'FAIL_IF_EXISTS' });
        return true;
      } catch (error) {
        // A confirmed existing claim always proceeds through reconciliation, never a second POST.
        if (await kvs.get(claim)) return false;
        throw error;
      }
    },
    createTask: createRetestTask,
    recoverTask,
  };
}
