import { expect, test } from 'vitest';
import {
  connectionsPath,
  rootRedirectTarget,
} from '../../src/routes/root-redirect.js';

const never = () => Promise.reject(new Error('The redirect asked for a list.'));

test('two connections go to the chooser without asking any server', async () => {
  let asked = 0;
  const target = await rootRedirectTarget({
    connectionIds: ['local', 'staging'],
    listNamespaces: () => {
      asked += 1;
      return Promise.resolve(['default']);
    },
    rememberedNamespace: () => 'default',
  });
  expect(target).toBe('/connections');
  expect(asked).toBe(0);
});

test('no connection goes to the chooser', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: [],
      listNamespaces: never,
      rememberedNamespace: () => undefined,
    }),
  ).toBe(connectionsPath);
});

test('one connection with one namespace goes to that namespace’s attention route', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: () => Promise.resolve(['default']),
      rememberedNamespace: () => undefined,
    }),
  ).toBe('/connections/local/namespaces/default');
});

test('a remembered namespace that is still listed goes there', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: () => Promise.resolve(['default', 'orders', 'billing']),
      rememberedNamespace: (id) => (id === 'local' ? 'orders' : undefined),
    }),
  ).toBe('/connections/local/namespaces/orders');
});

test('a remembered namespace that is gone falls through to the chooser', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: () => Promise.resolve(['default', 'billing']),
      rememberedNamespace: () => 'orders',
    }),
  ).toBe('/connections');
});

test('many namespaces and nothing remembered fall through to the chooser', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: () => Promise.resolve(['default', 'billing']),
      rememberedNamespace: () => undefined,
    }),
  ).toBe('/connections');
});

test('a list that fails falls through to the chooser and never to an error', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: never,
      rememberedNamespace: () => 'default',
    }),
  ).toBe('/connections');
});

test('a list that is slow is abandoned at the timeout and falls through', async () => {
  const started = Date.now();
  const target = await rootRedirectTarget({
    connectionIds: ['local'],
    timeoutMs: 40,
    listNamespaces: (_id, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
    rememberedNamespace: () => 'default',
  });
  expect(target).toBe('/connections');
  expect(Date.now() - started).toBeLessThan(2000);
});

test('a name with a slash, a space or non-ASCII characters is one encoded segment', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['team/prod é'],
      listNamespaces: () => Promise.resolve(['a b/中']),
      rememberedNamespace: () => undefined,
    }),
  ).toBe(
    `/connections/${encodeURIComponent('team/prod é')}/namespaces/${encodeURIComponent('a b/中')}`,
  );
});
