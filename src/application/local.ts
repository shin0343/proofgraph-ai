import { createService, type State } from './service';

export function createLocalService(storage: Storage = localStorage) {
  const key = 'proofgraph.local.v1';
  let pending: Promise<unknown> = Promise.resolve();
  const service = createService({
    async load() { const value = storage.getItem(key); return value ? JSON.parse(value) as State : undefined; },
    async save(state) { storage.setItem(key, JSON.stringify(state)); },
    async clear() { storage.removeItem(key); },
    async context(release) {
      return release.jiraIssue ? [{ source: 'Jira', status: 'unavailable', detail: 'Jira context is unavailable in the local preview.' }] : [];
    },
    async claim() { return false; },
    async createTask() { throw new Error('Open the installed app in Jira to create work items.'); },
  });
  return {
    call(method: string, payload?: unknown) {
      const operation = pending.then(() => service.call(method, payload));
      pending = operation.catch(() => undefined);
      return operation;
    },
  };
}
