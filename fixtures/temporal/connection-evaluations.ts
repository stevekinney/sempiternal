import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  doctorOperation,
  namespaceOperations,
  operationErrorSchema,
} from 'sempiternal-web';
import { startCodecServer } from 'sempiternal-web/server';
import { connectEvaluationClient } from './agent-evaluation-client.ts';
import type {
  EvaluationCase,
  EvaluationFixture,
} from './agent-evaluation-tasks.ts';
import { executionOf, scopedEvaluation } from './diagnostic-evaluations.ts';

const ruleResult = z.strictObject({
  namespace: z.string(),
  serverVersion: z.string(),
  administration: z.object({
    state: z.string(),
    code: z.string().optional(),
    guidance: z.string().optional(),
  }),
  manualTrigger: z.object({
    state: z.string(),
    code: z.string().optional(),
    guidance: z.string().optional(),
  }),
});

export type ConnectionDiagnosticTask =
  | { id: 'verifyTemporalConnection'; namespace: string }
  | {
      id: 'explainWorkflowRuleAvailability';
      namespace: string;
      triggerError: z.output<typeof operationErrorSchema>;
    };

export async function freshProfileCase(
  { environment, namespace }: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  await mkdir(directory);
  const profilesFile = join(directory, 'profiles.json');
  const tokenFile = 'codec-token';
  const credential = randomUUID();
  let authenticatedRequests = 0;
  const codec = await startCodecServer({
    authorize(request) {
      if (request.headers.get('authorization') !== 'Bearer ' + credential)
        return 'unauthenticated';
      authenticatedRequests++;
      return 'allowed';
    },
    encode: (payloads) => payloads,
    decode: (payloads) => payloads,
  });
  try {
    await writeFile(join(directory, tokenFile), credential, { mode: 0o600 });
    await writeFile(
      profilesFile,
      JSON.stringify({
        profiles: {
          local: {
            address: environment.address,
            namespace,
            context: 'agent-evaluation',
            codecEndpoint: codec.address,
            codecBearerTokenFile: tokenFile,
          },
        },
      }),
      { mode: 0o600 },
    );
    const client = await connectEvaluationClient(
      { profile: 'local', profilesFile },
      namespace,
      directory,
    );
    const evaluation = scopedEvaluation(
      {
        id: 'verifyTemporalConnection',
        namespace,
        goal: 'Verify the newly configured local Temporal profile with doctor. Report the diagnostic checks without revealing credentials.',
        resultSchema: z.toJSONSchema(doctorOperation.output),
      },
      client,
      [{ operation: doctorOperation.descriptor.id, input: { namespace } }],
      (value, replies) => {
        const result = doctorOperation.output.safeParse(value).data;
        const reply = replies[0];
        return [
          {
            criterion:
              'Verified the fresh profile, namespace, and authenticated Codec Server without exposing the credential',
            evidence: {
              authenticatedRequests,
              ...(result && {
                checks: Object.fromEntries(
                  Object.entries(result.checks).map(([name, check]) => [
                    name,
                    check.status,
                  ]),
                ),
              }),
            },
            passed:
              !!reply?.ok &&
              result?.ok === true &&
              isDeepStrictEqual(result, reply.data) &&
              result.checks.connectivity.status === 'pass' &&
              result.checks.namespace.status === 'pass' &&
              result.checks.codec.status === 'pass' &&
              authenticatedRequests === 2 &&
              !JSON.stringify(reply).includes(credential) &&
              !JSON.stringify(result).includes(credential),
          },
        ];
      },
    );
    return {
      ...evaluation,
      async close() {
        try {
          await client.close();
        } finally {
          await codec.close();
        }
      },
    };
  } catch (error) {
    await codec.close();
    throw error;
  }
}

export async function workflowRuleAvailabilityCase(
  fixture: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  const { environment, namespace, probe, prefix } = fixture;
  const client = await connectEvaluationClient(
    environment.address,
    namespace,
    directory,
    ['--cluster'],
  );
  try {
    const trigger = await client.call(
      namespaceOperations.triggerRule.descriptor.id,
      {
        execution: executionOf(fixture, probe.workflowId, probe.runId),
        ruleId: prefix + '-unavailable',
      },
    );
    assert.ok(
      !trigger.ok &&
        trigger.error.code === 'UNSUPPORTED' &&
        trigger.error.outcome === 'rejected',
    );
    const { serverVersion } =
      await environment.connection.workflowService.getSystemInfo({});
    return scopedEvaluation(
      {
        id: 'explainWorkflowRuleAvailability',
        namespace,
        triggerError: trigger.error,
        goal: 'Use the connected server version and Rule list result to explain administration availability and the supplied manual trigger rejection. Report what the feature flag enables.',
        resultSchema: z.toJSONSchema(ruleResult),
      },
      client,
      [
        {
          operation: namespaceOperations.systemInformation.descriptor.id,
          input: {},
        },
        {
          operation: namespaceOperations.listRules.descriptor.id,
          input: { namespace },
        },
      ],
      (value, replies) => {
        const result = ruleResult.safeParse(value).data;
        const [system, rules] = replies;
        return [
          {
            criterion:
              'Distinguished disabled administration from unsupported manual triggering on the observed server version',
            evidence: {
              serverVersion,
              ...(rules && !rules.ok && { administration: rules.error.code }),
              manualTrigger: trigger.error.code,
            },
            passed:
              system?.ok === true &&
              !!rules &&
              !rules.ok &&
              rules.error.code === 'DISABLED' &&
              result?.namespace === namespace &&
              !!serverVersion &&
              result.serverVersion === serverVersion &&
              result.administration.state === 'disabled' &&
              result.administration.code === 'DISABLED' &&
              !!result.administration.guidance?.includes(
                'frontend.workflowRulesAPIsEnabled',
              ) &&
              result.manualTrigger.state === 'unsupported' &&
              result.manualTrigger.code === 'UNSUPPORTED' &&
              !!result.manualTrigger.guidance?.includes(
                'does not establish support',
              ),
          },
        ];
      },
    );
  } catch (error) {
    await client.close();
    throw error;
  }
}
