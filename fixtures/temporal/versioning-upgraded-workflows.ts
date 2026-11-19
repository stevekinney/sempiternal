import { patched, sleep } from '@temporalio/workflow';
import { probeWorkflow as previousProbeWorkflow } from './workflows.ts';

export async function probeWorkflow(initial: string) {
  if (patched('toolkit-probe-initial-timer')) await sleep('1ms');
  return previousProbeWorkflow(initial);
}
