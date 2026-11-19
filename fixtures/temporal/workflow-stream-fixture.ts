import {
  condition,
  defineQuery,
  defineSignal,
  setHandler,
} from '@temporalio/workflow';
import { WorkflowStream } from '@temporalio/workflow-streams/workflow';
import type { WorkflowStreamState } from '@temporalio/workflow-streams/workflow';

export async function workflowStreamFixture(
  generation: number = 0,
  prior?: WorkflowStreamState,
): Promise<void> {
  const stream = new WorkflowStream(prior);
  let watermark = 0;
  let draining = false;
  let rollover = false;
  let finished = false;
  setHandler(defineQuery('fixtureStreamState'), () => ({
    watermark,
    draining,
    generation,
  }));
  setHandler(
    defineSignal<[offset: number]>('fixtureTruncateStream'),
    (offset) => {
      stream.truncate(offset);
      watermark = offset;
    },
  );
  setHandler(defineSignal('fixtureDrainStream'), () => {
    stream.detachPollers();
    draining = true;
  });
  setHandler(defineSignal('fixtureRollStream'), () => {
    rollover = true;
  });
  setHandler(defineSignal('fixtureCloseStream'), () => {
    finished = true;
  });
  if (generation > 0) stream.topic('alpha').publish('successor');
  await condition(() => rollover || finished);
  if (rollover)
    await stream.continueAsNew<typeof workflowStreamFixture>((state) => [
      generation + 1,
      state,
    ]);
  stream.detachPollers();
}
