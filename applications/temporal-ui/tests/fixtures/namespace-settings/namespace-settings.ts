// Stubbed namespace settings and the gateway handlers that serve them, validated against each
// operation's output schema by the stub, so a drifting fixture throws. A namespace here keeps its
// state, so a spec that switches archival or removes an attribute sees the next read change.

import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';
import {
  accepted,
  capabilities,
  failure,
  planHandlers,
} from '../deployments/deployments.ts';

export { accepted, capabilities, failure, planHandlers };

export const connectionId = 'local';
export const namespaceName = 'default';

export type StubRule = {
  id: string;
  /** The activity predicate, or `unknown` for a trigger the toolkit does not name. */
  predicate: string | 'unknown';
  expiresAt?: string;
  /** The code a describe of this rule is refused with. */
  describeFails?: 'FORBIDDEN' | 'UNAVAILABLE';
};
export type StubNamespace = {
  retentionDays: number;
  archival: boolean;
  /** The address history archives to, which the server reports even while archival is off. */
  archivalUri: string | undefined;
  description: string;
  ownerEmail: string;
  customAttributes: Record<string, string>;
  rules: StubRule[];
  /** The namespace serves no workflow rules. */
  rulesOff: boolean;
};

export const systemAttributes: Record<string, string> = {
  BatcherNamespace: 'keyword',
  BuildIds: 'keyword-list',
  CloseTime: 'datetime',
  ExecutionDuration: 'integer',
  ExecutionStatus: 'keyword',
  RunId: 'keyword',
  StartTime: 'datetime',
  WorkflowId: 'keyword',
  WorkflowType: 'keyword',
};

/** A rule whose trigger the toolkit does not name. */
export const legacyRule: StubRule = {
  id: 'legacy-trigger',
  predicate: 'unknown',
};

export const baseNamespace = (): StubNamespace => ({
  retentionDays: 3,
  archival: false,
  archivalUri: 'file:///var/temporal/archive',
  description: 'The default namespace.',
  ownerEmail: 'platform@example.com',
  // Eight custom attributes, one of them of a type the toolkit does not name, and one rule: the
  // counts the page draws.
  customAttributes: {
    CustomerId: 'keyword',
    OrderNotes: 'text',
    OrderTotal: 'double',
    ItemCount: 'integer',
    IsGift: 'boolean',
    ShipBy: 'datetime',
    Tags: 'keyword-list',
    LegacyScore: 'unknown',
  },
  rules: [
    {
      id: 'pause-flaky-charge',
      predicate: "ActivityType = 'chargeCard' AND Attempt > 3",
      expiresAt: '2026-12-31T00:00:00Z',
    },
  ],
  rulesOff: false,
});

const second = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

const archivalOf = (on: boolean, uri: string | undefined) => ({
  state: on ? ('enabled' as const) : ('disabled' as const),
  stateCode: on ? 2 : 1,
  ...(uri === undefined ? {} : { uri }),
});

export const describeData = (state: StubNamespace) => ({
  namespaceInfo: {
    id: 'ns-default',
    name: namespaceName,
    description: state.description,
    ownerEmail: state.ownerEmail,
    state: 'registered' as const,
    stateCode: 1,
  },
  isGlobal: false,
  historyArchival: archivalOf(state.archival, state.archivalUri),
  visibilityArchival: archivalOf(false, undefined),
  retention: second(state.retentionDays * 86_400_000),
  observation: {},
});

export const attributesData = (state: StubNamespace) => ({
  systemAttributes,
  customAttributes: state.customAttributes,
  storageSchema: {},
  observation: {},
});

export const ruleData = (rule: StubRule) => ({
  id: rule.id,
  description: '',
  ...(rule.expiresAt === undefined
    ? {}
    : { expiresAt: second(Date.parse(rule.expiresAt)) }),
  trigger:
    rule.predicate === 'unknown'
      ? { type: 'unknown' as const, observation: {} }
      : { type: 'activity-start' as const, predicate: rule.predicate },
  actions: [{ type: 'pause-activity' as const }],
  observation: {},
});

export const notFound = (what: string): StubAnswer => ({
  error: {
    code: 'NOT_FOUND',
    message: `${what} is not known to Temporal.`,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
});

/**
 * The handlers a settings page needs on a host that allows direct commands. The plan handlers
 * apply a removal to the state, so the read after the apply no longer names it.
 */
export function settingsHandlers(
  state: StubNamespace = baseNamespace(),
): StubHandlers {
  const removed = (input: unknown) => {
    const { request } = input as {
      request: { operation: string; input: Record<string, unknown> };
    };
    return request;
  };
  return {
    'connection.capabilities': capabilities(),
    'namespace.describe': () => ({ data: describeData(state) }),
    'namespace.search-attributes': () => ({ data: attributesData(state) }),
    'workflow-rule.list': () =>
      state.rulesOff
        ? failure('DISABLED', 'Workflow Rules are disabled in this namespace.')
        : {
            data: {
              entries: state.rules.map(ruleData),
              observation: {},
            },
          },
    'workflow-rule.describe': (input) => {
      const { ruleId } = input as { ruleId: string };
      const rule = state.rules.find((candidate) => candidate.id === ruleId);
      if (rule === undefined) return notFound('The workflow rule');
      if (rule.describeFails !== undefined)
        return failure(rule.describeFails, 'The rule could not be described.');
      return { data: { rule: ruleData(rule) } };
    },
    'namespace.update': (input) => {
      const { historyArchival, retention } = input as {
        historyArchival?: { state: 'enabled' | 'disabled' };
        retention?: { seconds: string };
      };
      if (historyArchival !== undefined)
        state.archival = historyArchival.state === 'enabled';
      if (retention !== undefined)
        state.retentionDays = Number(retention.seconds) / 86_400;
      return accepted();
    },
    ...planHandlers((input) => {
      const request = removed((input as { plan: { request: unknown } }).plan);
      if (request.operation === 'namespace.remove-search-attributes') {
        for (const name of request.input.attributes as string[])
          delete state.customAttributes[name];
      } else if (request.operation === 'workflow-rule.delete') {
        state.rules = state.rules.filter(
          (rule) => rule.id !== request.input.ruleId,
        );
      }
      return accepted();
    }),
  };
}

/**
 * The reads the settings page makes, for a shell spec that only needs the page to load: a
 * namespace with nothing custom and no rules.
 */
export function quietSettingsHandlers(): StubHandlers {
  return settingsHandlers({
    ...baseNamespace(),
    customAttributes: {},
    rules: [],
  });
}
