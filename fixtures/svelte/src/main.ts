import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Fixture mount target is missing');
const scenario = new URLSearchParams(location.search).get('resource');
if (scenario) {
  const output = document.createElement('output');
  output.setAttribute('aria-label', 'Resource scenario');
  target.append(output);
  void import('./resource-scenarios.svelte.js')
    .then(async ({ resourceScenarios }) => {
      const run = Object.entries(resourceScenarios).find(
        ([name]) => name === scenario,
      )?.[1];
      if (!run) throw new Error(`Unknown resource scenario ${scenario}`);
      await run();
      output.textContent = 'passed';
    })
    .catch((error: unknown) => {
      output.textContent = String(error);
    });
} else {
  mount(App, { target });
}
