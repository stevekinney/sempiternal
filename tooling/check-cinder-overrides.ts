// Cinder overrides are a budget, not a habit. The application's overrides live in one stylesheet,
// inside `@layer app.overrides`, so they beat Cinder's layers without unlayered CSS (which would
// beat every layer). This check fails when the stylesheet holds more rules than its budget allows
// or holds a rule outside the layer.
//
// Usage: node tooling/check-cinder-overrides.ts [--stylesheet <path>] [--budget <path>]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const shell = join(root, 'applications/temporal-ui/src/lib/shell');

/** Strips comments, then counts the rules directly inside `@layer app.overrides { ... }`. */
export function inspectOverrides(css: string): {
  rules: number;
  outsideLayer: number;
} {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let rules = 0;
  let outsideLayer = 0;
  let insideOverrides = false;
  let preludeStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '{') {
      const prelude = text.slice(preludeStart, index).trim();
      if (depth === 0) {
        if (/^@layer\s+app\.overrides$/.test(prelude)) insideOverrides = true;
        else outsideLayer += 1;
      } else if (depth === 1 && insideOverrides) {
        rules += 1;
      }
      depth += 1;
      preludeStart = index + 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) insideOverrides = false;
      preludeStart = index + 1;
    } else if (character === ';') {
      preludeStart = index + 1;
    }
  }
  return { rules, outsideLayer };
}

export function checkOverrides(css: string, budget: number): string[] {
  const { rules, outsideLayer } = inspectOverrides(css);
  const problems: string[] = [];
  if (outsideLayer > 0)
    problems.push(`${outsideLayer} rule(s) sit outside @layer app.overrides`);
  if (rules > budget)
    problems.push(`${rules} override rules exceed the budget of ${budget}`);
  return problems;
}

if (import.meta.main) {
  const argument = (name: string, fallback: string) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
  };
  const css = readFileSync(
    argument('--stylesheet', join(shell, 'cinder-overrides.css')),
    'utf8',
  );
  const budget = (
    JSON.parse(
      readFileSync(
        argument('--budget', join(shell, 'cinder-overrides.budget.json')),
        'utf8',
      ),
    ) as { value: number }
  ).value;
  const problems = checkOverrides(css, budget);
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      `Cinder overrides are within budget (${inspectOverrides(css).rules} of ${budget}).`,
    );
  process.exit(problems.length === 0 ? 0 : 1);
}
