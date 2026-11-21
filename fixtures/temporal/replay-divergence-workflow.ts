import { probeWorkflow as compatibleProbe } from './workflows.ts';
import { probeWorkflow as incompatibleProbe } from './replay-incompatible-workflow.ts';

export async function probeWorkflow(initial: string) {
  return initial === 'replay-control'
    ? compatibleProbe(initial)
    : incompatibleProbe();
}
