import { z } from 'zod';
import type { Release } from '../domain';
import type { ReleaseContext } from '../engine/types';

const remoteId = z.string().regex(/^\d{1,24}$/);
const policyVersionPattern = '[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}';
const jiraPolicy = new RegExp('^pg-policy-(' + policyVersionPattern + ')$');
const graphPolicy = new RegExp('\\[PG policy (' + policyVersionPattern + ')\\]$');

export const jiraIssueResult = z.object({
  id: remoteId, key: z.string().min(1).max(40),
  fields: z.object({
    labels: z.array(z.string()).max(200),
    project: z.object({ id: remoteId }),
    status: z.object({ name: z.string().min(1).max(100) }),
  }),
});

export const policyPageOperation = 'proofgraph_linkedPolicy';
export const policyPageQuery = `query ${policyPageOperation}($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 2) {
    pageInfo { hasNextPage }
    edges {
      node {
        columns {
          key
          value {
            __typename
            ... on CypherQueryResultNode {
              id
              data {
                __typename
                ... on ConfluencePage { pageId title status }
              }
            }
          }
        }
      }
    }
  }
}`;

const graphResult = z.object({
  errors: z.array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() })).optional(),
  data: z.object({
    customQuery: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean() }),
      edges: z.array(z.object({
        node: z.object({
          columns: z.array(z.object({
            key: z.string(),
            value: z.object({
              __typename: z.string(),
              id: z.string().optional(),
              data: z.object({
                __typename: z.string(),
                pageId: remoteId.nullish(),
                title: z.string().max(300).nullish(),
                status: z.string().nullish(),
              }).nullish(),
            }).nullable(),
          })).max(2),
        }),
      })).max(2),
    }).nullish(),
  }).nullish(),
});

export function failure(source: ReleaseContext['source'], status?: number): ReleaseContext {
  if (status === 401 || status === 403)
    return { source, status: 'access_denied', detail: 'The current account could not authorize this read.' };
  if (status === 404)
    return { source, status: 'incomplete', detail: 'The configured resource could not be found or is hidden.' };
  return { source, status: 'unavailable', detail: 'The source could not be read. Try the verification again.' };
}

function versionStatus(release: Release, context: ReleaseContext, version: string): ReleaseContext {
  return release.rules.some(rule => rule.policyVersion !== version)
    ? { ...context, status: 'mismatch', version, detail: 'The active source policy version differs from the release policy snapshot.' }
    : { ...context, version };
}

export function jiraContext(release: Release, issue: z.infer<typeof jiraIssueResult>): ReleaseContext {
  const ref = issue.key;
  const context: ReleaseContext = {
    source: 'Jira', status: 'ready', ref, detail: 'Work item status: ' + issue.fields.status.name,
  };
  const labels = issue.fields.labels.filter(label => label.startsWith('pg-policy-'));
  if (labels.length === 0) return context;
  const version = labels.length === 1 ? jiraPolicy.exec(labels[0])?.[1] : undefined;
  if (!version) return { ...context, status: 'incomplete', detail: 'Set a single valid pg-policy version label.' };
  return versionStatus(release, context, version);
}

export function graphContext(release: Release, pageAri: string, raw: unknown): ReleaseContext {
  const source = 'Teamwork Graph';
  const parsed = graphResult.safeParse(raw);
  if (!parsed.success) return failure(source);
  const { data, errors } = parsed.data;
  if (errors?.length) {
    const forbidden = errors.some(error => ['FORBIDDEN', 'UNAUTHORIZED', 'NOT_OWNER'].includes(error.extensions?.code ?? ''));
    return failure(source, forbidden ? 403 : undefined);
  }
  const result = data?.customQuery;
  if (!result) return failure(source);
  const matches = result.edges.flatMap(edge => edge.node.columns).filter(column => column.key === 'policyPage');
  const page = matches.length === 1 ? matches[0].value : undefined;
  if (result.pageInfo.hasNextPage || !page || page.__typename !== 'CypherQueryResultNode' ||
      page.id !== pageAri || page.data?.__typename !== 'ConfluencePage' || page.data.pageId !== release.graphPageId ||
      page.data.status !== 'CURRENT') {
    return { source, status: 'incomplete', detail: 'The required published policy page link was absent, inaccessible or ambiguous.' };
  }
  const context: ReleaseContext = {
    source, status: 'ready', ref: pageAri, detail: 'Verified the Jira release link to its configured Confluence policy page.',
  };
  const version = graphPolicy.exec(page.data.title ?? '')?.[1];
  if (!version) return { ...context, status: 'incomplete', detail: 'The policy page needs a [PG policy <version>] title suffix.' };
  return versionStatus(release, context, version);
}
