import { describe, expect, it } from 'vitest';
import {
  bundleBytes,
  checkBundleText,
  defaultProjectName,
} from '../../../src/pages/executions/lib/view-bundle.js';
import {
  isBuiltInView,
  kibibytes,
  maximumBundleBytes,
  maximumPortableViews,
  viewNamePattern,
  viewTitle,
  windowText,
} from '../../../src/pages/executions/lib/view-model.js';
import { sealSavedViewBundle } from 'sempiternal-web';

describe('view titles', () => {
  it('reads a view name as a title and leaves the name itself for the tooltip', () => {
    expect(viewTitle('recent-failures')).toBe('Recent failures');
    expect(viewTitle('task-issues')).toBe('Task issues');
    expect(viewTitle('a')).toBe('A');
    expect(viewTitle('failed-orders-7-days')).toBe('Failed orders 7 days');
  });

  it('is empty for no view', () => {
    expect(viewTitle('')).toBe('');
  });
});

describe('view names', () => {
  it('accepts the gateway pattern and nothing else', () => {
    for (const good of ['a', '0', 'failed-orders', 'a'.repeat(64), 'x-1'])
      expect(viewNamePattern.test(good), good).toBe(true);
    for (const bad of [
      '',
      '-a',
      'A',
      'a b',
      'a_b',
      'a'.repeat(65),
      'ünï',
      'a.b',
    ])
      expect(viewNamePattern.test(bad), bad).toBe(false);
  });

  it('knows the two built-in views', () => {
    expect(isBuiltInView('recent-failures')).toBe(true);
    expect(isBuiltInView('task-issues')).toBe(true);
    expect(isBuiltInView('mine')).toBe(false);
  });
});

describe('windows and sizes', () => {
  it('says a window in words', () => {
    expect(windowText(undefined)).toBe('no window');
    expect(windowText(3600)).toBe('the last hour');
    expect(windowText(86_400)).toBe('the last day');
    expect(windowText(604_800)).toBe('the last 7 days');
    expect(windowText(90)).toBe('the last 90 seconds');
  });

  it('states the export limits', () => {
    expect(maximumPortableViews).toBe(100);
    expect(maximumBundleBytes).toBe(512 * 1024);
    expect(kibibytes(2048)).toBe('2.0');
  });
});

describe('bundles', () => {
  const body = {
    version: 1 as const,
    mode: 'saved-views' as const,
    project: 'orders-views',
    sourceNamespace: 'orders',
    views: [
      {
        name: 'failed-orders',
        preset: {
          version: 1 as const,
          criteria: {
            namespace: 'orders',
            query: "ExecutionStatus = 'Failed'",
          },
        },
      },
    ],
  };

  it('accepts a sealed bundle and refuses an edited one', async () => {
    const bundle = await sealSavedViewBundle(body);
    expect((await checkBundleText(JSON.stringify(bundle))).ok).toBe(true);
    expect(
      (await checkBundleText(JSON.stringify(bundle).replace('Failed', 'Faild')))
        .ok,
    ).toBe(false);
    expect((await checkBundleText('{')).ok).toBe(false);
    expect((await checkBundleText('{"version":1}')).ok).toBe(false);
  });

  it('counts the bytes a bundle occupies', async () => {
    const bundle = await sealSavedViewBundle(body);
    expect(bundleBytes(bundle)).toBe(
      new TextEncoder().encode(JSON.stringify(bundle)).byteLength,
    );
  });

  it('names a project from a namespace so the name always passes the pattern', () => {
    expect(defaultProjectName('orders')).toBe('orders-views');
    expect(defaultProjectName('Team.Orders_v2')).toBe('team-orders-v2-views');
    expect(defaultProjectName('...')).toBe('saved-views');
    expect(viewNamePattern.test(defaultProjectName('x'.repeat(255)))).toBe(
      true,
    );
  });
});
