import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../src/pages/executions', import.meta.url).pathname;
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sources(path) : [path];
  });
}
const files = sources(root).map((path) => ({
  path,
  text: readFileSync(path, 'utf8'),
}));

describe('what the Executions page does not draw', () => {
  it('has sources to check', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('has no sample-only caption', () => {
    for (const { path, text } of files)
      expect(text, path).not.toMatch(/Example rows/);
  });

  it('has no example Toggle or control the prototype used to switch a scenario', () => {
    for (const { path, text } of files) {
      expect(text, path).not.toMatch(/Example: the host/);
      expect(text, path).not.toMatch(/label=["']Example/);
      expect(text, path).not.toMatch(/Change one character/);
    }
  });

  it('never names archive search or signal-with-start, which are not drawn', () => {
    for (const { path, text } of files) {
      expect(text, path).not.toMatch(/archival\.workflow-search/);
      expect(text, path).not.toMatch(/workflow\.signal-with-start/);
    }
  });

  it('loads and empties through the shared state gate, with no bare reading line', () => {
    for (const { path, text } of files) {
      expect(text, path).not.toMatch(/InlineLoading/);
      expect(text, path).not.toMatch(/Reading (workflow|saved|the project)/);
      expect(text, path).not.toMatch(/<EmptyState/);
    }
  });

  it('never leads an error with its code, and keeps no copy of the shared read failure', () => {
    for (const { path, text } of files) {
      expect(text, path).not.toMatch(/\.code\}\.\s/);
      expect(path).not.toMatch(/components\/read-failure\.svelte$/);
    }
  });
});
