import { sleep } from '@temporalio/workflow';

export async function probeWorkflow() {
  await sleep('1 day');
}
