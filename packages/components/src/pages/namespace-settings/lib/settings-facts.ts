// What the namespace settings page says about a namespace, from what the gateway returned. A fact
// the server did not report is said so, and a type the toolkit does not name stays `unknown`.
import { preciseMilliseconds } from '../../../lib/worker-facts.js';
import type { NamespaceDescription, WorkflowRule } from '../operations.js';
import { updateNamespace } from '../operations.js';
import { formatRetention } from '../../namespaces/namespace-rows.js';

export type AttributeRow = { id: string; name: string; type: string };

/** A namespace's attributes as rows, by name, so the order never depends on the server's. */
export function attributeRows(
  attributes: Readonly<Record<string, string>>,
): AttributeRow[] {
  return Object.entries(attributes)
    .map(([name, type]) => ({ id: name, name, type }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** `unknown` is the type the server reports when it names one this toolkit does not. */
export const hasUnknownType = (rows: readonly AttributeRow[]) =>
  rows.some((row) => row.type === 'unknown');

/** How long closed runs are kept, as the server reports it. */
export const retentionText = (description: NamespaceDescription) =>
  formatRetention(description.retention);

/** The address history is archived to, as the server reports it, when it reports one. */
export const archivalAddress = (
  description: NamespaceDescription,
): string | undefined => {
  const uri = description.historyArchival.uri;
  return uri === undefined || uri === '' ? undefined : uri;
};

export const archivalOn = (description: NamespaceDescription) =>
  description.historyArchival.state === 'enabled';

/**
 * Archival can be turned on only with an address, and the page draws no field for one, so the
 * switch turns it on with the address the server already reports, and cannot when it reports none.
 */
export const canSwitchArchival = (description: NamespaceDescription) =>
  archivalOn(description) || archivalAddress(description) !== undefined;

/**
 * `namespace.update` with one change. The call carries the namespace's own description (it is a
 * required field and an update replaces it) and its owner when that is an address the contract
 * accepts.
 */
function updateRequest<Change extends Record<string, unknown>>(
  namespace: string,
  description: NamespaceDescription,
  change: Change,
) {
  const base = {
    namespace,
    description: description.namespaceInfo.description,
    ...change,
  };
  const owner = description.namespaceInfo.ownerEmail;
  const withOwner = { ...base, ownerEmail: owner };
  return owner !== '' && updateNamespace.input.safeParse(withOwner).success
    ? withOwner
    : base;
}

/** `namespace.update` for the archival switch. */
export function archivalRequest(
  namespace: string,
  description: NamespaceDescription,
  enable: boolean,
) {
  const address = archivalAddress(description);
  return updateRequest(namespace, description, {
    historyArchival:
      enable && address !== undefined
        ? { state: 'enabled' as const, uri: address }
        : { state: 'disabled' as const },
  });
}

/** The retentions the Select offers: a day, three days and thirty days, in seconds. */
export const standardRetentions = [86_400, 259_200, 2_592_000] as const;

/**
 * The retention as whole seconds in text, which is the Select's value, or an empty string when
 * the server reports none.
 */
export const retentionSeconds = (description: NamespaceDescription) =>
  description.retention === undefined
    ? ''
    : String(BigInt(description.retention.seconds));

/** The Select's options: the standard ones and the retention the server reports, shortest first. */
export function retentionOptions(description: NamespaceDescription) {
  const reported = retentionSeconds(description);
  const seconds = new Set<string>(standardRetentions.map(String));
  if (reported !== '') seconds.add(reported);
  const options = [...seconds]
    .sort((left, right) => Number(left) - Number(right))
    .map((value) => ({
      value,
      label: formatRetention({ seconds: value, nanos: 0 }),
    }));
  return reported === ''
    ? [{ value: '', label: retentionText(description) }, ...options]
    : options;
}

/** Whether a retention in seconds is shorter than the one the server keeps. */
export const shortensRetention = (
  description: NamespaceDescription,
  seconds: string,
) => {
  const reported = retentionSeconds(description);
  return (
    reported !== '' && seconds !== '' && Number(seconds) < Number(reported)
  );
};

/** `namespace.update` for a new retention, in whole seconds. */
export const retentionRequest = (
  namespace: string,
  description: NamespaceDescription,
  seconds: string,
) =>
  updateRequest(namespace, description, {
    retention: { seconds, nanos: 0 },
  });

export type RuleRow = {
  id: string;
  when:
    | { kind: 'activity-start'; predicate: string }
    | { kind: 'unknown' }
    | { kind: 'unread'; code: string };
  effect: string;
  expires: string;
};

const utc = (milliseconds: number) =>
  `${new Date(milliseconds).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  })} UTC`;

const actionWord = (action: WorkflowRule['actions'][number]) =>
  action.type === 'pause-activity'
    ? 'Pause the activity'
    : 'An action this toolkit does not name';

/** A rule as a row, from `workflow-rule.describe`. */
export function ruleRow(rule: WorkflowRule): RuleRow {
  return {
    id: rule.id,
    when:
      rule.trigger.type === 'activity-start'
        ? { kind: 'activity-start', predicate: rule.trigger.predicate }
        : { kind: 'unknown' },
    effect:
      rule.actions.length === 0
        ? 'No action'
        : rule.actions.map(actionWord).join(', '),
    expires:
      rule.expiresAt === undefined
        ? 'Does not expire'
        : utc(preciseMilliseconds(rule.expiresAt)),
  };
}

/** A rule whose description could not be read: it is still listed, and says what failed. */
export const unreadRule = (id: string, code: string): RuleRow => ({
  id,
  when: { kind: 'unread', code },
  effect: 'Not reported',
  expires: 'Not reported',
});
