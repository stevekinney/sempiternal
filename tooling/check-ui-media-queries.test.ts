import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedUses,
  checkMediaQueries,
  findProblems,
} from './check-ui-media-queries.ts';

const behaviour = { kind: 'behaviour', reason: 'x' } as const;
const afterHydration = { kind: 'after-hydration', reason: 'x' } as const;

test('a source with no media query needs no entry', () => {
  assert.deepEqual(findProblems('a.svelte', '<p>hi</p>', undefined), []);
});

test('a MediaQuery with a fallback in a source that is not allowed fails', () => {
  const source = `<script>const narrow = new MediaQuery('max-width: 899px', false);</script>`;
  assert.equal(findProblems('a.svelte', source, undefined).length, 1);
});

test('a matchMedia call in a source that is not allowed fails', () => {
  assert.equal(
    findProblems('a.ts', `matchMedia('(pointer: coarse)')`, undefined).length,
    1,
  );
});

test('an allowed behaviour use may read the query in the script but not in the template', () => {
  const script = `<script>const narrow = new MediaQuery('max-width: 899px', false);\n$effect(() => { if (!narrow.current) close(); });</script>\n<div></div>`;
  assert.deepEqual(findProblems('a.svelte', script, behaviour), []);
  const markup = `<script>const narrow = new MediaQuery('max-width: 899px', false);</script>\n{#if narrow.current}<nav />{/if}`;
  assert.equal(findProblems('a.svelte', markup, behaviour).length, 1);
});

test('an allowed behaviour use may not decide the template through a derived value', () => {
  const direct = `<script>const narrow = new MediaQuery('max-width: 899px', false);\nconst railless = $derived(narrow.current || reviewing);</script>\n{#if railless}<nav />{/if}`;
  assert.equal(findProblems('a.svelte', direct, behaviour).length, 1);
  const chained = `<script>const narrow = new MediaQuery('max-width: 899px', false);\nconst a = $derived(narrow.current);\nconst b = $derived.by(() => a && x);</script>\n<div class:b />\n{#if b}<nav />{/if}`;
  assert.equal(findProblems('a.svelte', chained, behaviour).length, 1);
  const scriptOnly = `<script>const narrow = new MediaQuery('max-width: 899px', false);\nconst railless = $derived(narrow.current);\n$effect(() => { if (railless) close(); });</script>\n<div></div>`;
  assert.deepEqual(findProblems('a.svelte', scriptOnly, behaviour), []);
});

test('a use created only after hydration may read the query in the template', () => {
  const source = `<script>const phone = new MediaQuery('max-width: 699px');</script>\n{#if phone.current}<p />{/if}`;
  assert.deepEqual(findProblems('a.svelte', source, afterHydration), []);
});

test('an allowed entry whose source no longer uses a media query fails', () => {
  assert.equal(findProblems('a.svelte', '<p />', behaviour).length, 1);
});

test('the repository decides no layout with a JavaScript media query', () => {
  assert.deepEqual(
    checkMediaQueries(new URL('..', import.meta.url).pathname),
    [],
  );
  assert.ok(Object.keys(allowedUses).length > 0);
});
