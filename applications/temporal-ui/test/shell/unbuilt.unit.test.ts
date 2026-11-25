import { expect, test } from 'vitest';
import { routeRegistry } from '../../src/lib/generated/routes.js';
import { buildPath, matchRoute } from '../../src/lib/route-registry.js';
import { loadUnbuilt } from '../../src/lib/unbuilt.js';

const sample = (parameter: string) => `sample ${parameter}`;

const forms = routeRegistry.flatMap((entry) => [
  { id: entry.id, form: 'detail', pattern: entry.kitPattern },
  ...(entry.listKitPattern === undefined
    ? []
    : [{ id: entry.id, form: 'list', pattern: entry.listKitPattern }]),
]);

test('the catch-all load serves every registry pattern and every list pattern', () => {
  expect(forms).toHaveLength(31);
  for (const { id, form, pattern } of forms) {
    const parameters = Object.fromEntries(
      [...pattern.matchAll(/:([A-Za-z]+)/g)].map((match) => [
        match[1] ?? '',
        sample(match[1] ?? ''),
      ]),
    );
    const path =
      pattern === '/'
        ? '/'
        : pattern.replace(/:([A-Za-z]+)/g, (_, name: string) =>
            encodeURIComponent(sample(name)),
          );
    const loaded = loadUnbuilt(path);
    expect(loaded).toMatchObject({ status: 'unbuilt', routeId: id, pattern });
    expect(loaded.parameters).toEqual(parameters);
    expect(matchRoute(path)?.form).toBe(form);
  }
});

test('an unknown path is a 404', () => {
  for (const path of [
    '/nope',
    '/connections/a/b/c',
    '/connections/local/namespaces/default/unknown',
  ]) {
    expect(() => loadUnbuilt(path)).toThrow(
      expect.objectContaining({ status: 404 }),
    );
  }
});

test('identifiers with slashes, percent signs, spaces and non-ASCII characters stay one segment', () => {
  const identifier = 'a/b%c dé中';
  const entry = routeRegistry.find((candidate) => candidate.id === 'run-now');
  const path = buildPath(entry!, {
    connectionId: 'c',
    namespace: 'n',
    workflowId: identifier,
    runId: 'r',
  });
  expect(path).toContain(encodeURIComponent(identifier));
  expect(loadUnbuilt(path!).parameters.workflowId).toBe(identifier);
});

test('a deployment named versions is addressable, the bare versions path is not, and the list is its own page', () => {
  const base = '/connections/c/namespaces/n';
  expect(loadUnbuilt(`${base}/deployments/versions/versions/b1`)).toMatchObject(
    { routeId: 'deployments' },
  );
  expect(() => loadUnbuilt(`${base}/deployments/versions`)).toThrow();
  expect(loadUnbuilt(`${base}/deployments`).routeId).toBe('deployment-list');
  expect(loadUnbuilt(`${base}/task-queues`).routeId).toBe('task-queues');
});
