// The state of the composer and the three ways it sends: a Query is a read that answers on the
// spot, a Signal is recorded in the History, and an Update is accepted by the workflow and can be
// refused by it. Nothing is sent until the arguments pass the checks the source allows, and a
// message the checks refuse sends no request at all. A Signal or an Update is shown as a pipeline
// of what has been observed (checked, dispatched, accepted, seen in the History), and the last step
// comes from reading the History, never from a timer.
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
  type RecoveryReceipt,
  type WorkflowExecution,
} from 'sempiternal-web';
import type { CapabilityKind } from '../../lib/capability.js';
import type { createCommandOperation } from '../../resources/command-operation.svelte.js';
import {
  argumentsProblem,
  checkFields,
  wireArguments,
} from '../executions/lib/start-form.js';
import {
  inspectWrite,
  queryWorkflow,
  readNewestHistory,
  signalWorkflow,
  updateWorkflow,
  type MessageArguments,
} from './operations.js';
import { answerOf, type Answer } from './lib/answer.js';
import {
  messageKinds,
  type Handler,
  type MessageKind,
} from './lib/handlers.js';
import {
  checksArguments,
  listsHandlers,
  type FormSource,
} from './lib/source.js';
import { findRecorded, newestEventId, type Wanted } from './lib/observe.js';

/** How the arguments were checked before they were sent. */
export type Checked = 'manifest' | 'raw-skipped' | 'metadata' | 'unchecked';

/** What the host's receipt store held for an Update. `not-configured` is a host that keeps none. */
export type ReceiptNote =
  | 'none-found'
  | 'accepted'
  | 'prepared'
  | 'not-configured'
  /** The host keeps receipts for another caller, so it holds none for this one. */
  | 'not-yours';

export type Observation =
  | { state: 'looking' }
  | { state: 'seen'; eventId: string; eventType: string }
  | { state: 'not-seen' }
  | { state: 'unavailable' };

export type UpdateOutcome =
  { state: 'running' } | { state: 'completed'; answer: Answer };

export type Result =
  | { type: 'querying'; name: string }
  | { type: 'query'; name: string; answer: Answer; at: number }
  | {
      type: 'sent';
      kind: 'signal' | 'update';
      name: string;
      requestId: string | undefined;
      updateId: string | undefined;
      checked: Checked;
      /** How far the server has taken it: not yet answered, admitted, accepted or completed. */
      stage: 'sending' | 'admitted' | 'accepted' | 'completed';
      outcome: UpdateOutcome | undefined;
      receipt: ReceiptNote | undefined;
      observation: Observation;
    }
  | {
      type: 'rejected';
      name: string;
      updateId: string;
      /** What the History held for the Update when it was looked at once, straight after. */
      recorded:
        | { state: 'none' }
        | { state: 'found'; eventId: string; eventType: string }
        | { state: 'unreadable' };
    }
  | {
      type: 'refused';
      reason: 'already-sent' | 'conflict';
      updateId: string;
      /** What the host's receipt says, when the refusal came from reading it. */
      local: 'prepared' | 'accepted' | undefined;
    }
  | {
      type: 'unknown';
      kind: 'signal' | 'update';
      name: string;
      updateId: string | undefined;
      code: string;
      /**
       * For a Signal, what the run's History shows after it: `looking` while the page checks, `seen`
       * when it recorded the Signal, `not-seen` when the looks found nothing, and `unreadable` when
       * the History could not be read. Send stays held until it is `seen` or `not-seen`.
       */
      recorded?: 'looking' | 'seen' | 'not-seen' | 'unreadable';
    }
  | {
      type: 'failed';
      kind: MessageKind | 'receipt';
      error: Pick<OperationError, 'code' | 'message' | 'outcome'>;
    };

/** Why the Send button is held back. */
export type HeldBack =
  | { reason: 'closed' }
  | { reason: 'unconfirmed' }
  | { reason: 'no-worker' }
  | { reason: 'capability'; kind: CapabilityKind };

export type Validation = { checked: 'manifest' | 'raw' | 'name' };

/** The codes a host answers when it keeps no receipts: the operation is not installed. */
const noReceiptStore: readonly string[] = ['INVALID_INPUT', 'UNSUPPORTED'];

/** How long the page waits between looks at the History, and so how many looks it takes. */
const lookDelays = [500, 1000, 1500, 2000, 3000];

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const detailOf = (
  error: unknown,
): Pick<OperationError, 'code' | 'message' | 'outcome'> =>
  error instanceof TemporalOperationError
    ? {
        code: error.detail.code,
        message: error.detail.message,
        outcome: error.detail.outcome,
      }
    : {
        code: 'INTERNAL',
        message: 'The request could not be completed.',
        outcome: 'not-dispatched',
      };

export type ComposerInputs = {
  transport: () => OperationTransport;
  execution: () => WorkflowExecution;
  source: () => FormSource;
  closed: () => boolean;
  workers: () => 'polling' | 'none' | 'unknown';
  commands: () => ReturnType<typeof createCommandOperation>;
  /** The kind the address names, if it names one. */
  initialKind: () => string | null | undefined;
  /** The capability kind that holds a call back, when the host reports one that does. */
  blocked: (
    kind: 'signal' | 'update',
    name: string,
  ) => CapabilityKind | undefined;
  onkind?: (kind: MessageKind) => void;
  /** A composer drawn only for its shape never sends. */
  inert?: boolean;
};

export function createComposer(inputs: ComposerInputs) {
  const start = inputs.initialKind();
  let kind = $state<MessageKind>(
    messageKinds.find((candidate) => candidate === start) ??
      (inputs.closed() ? 'query' : 'signal'),
  );
  let handlerName = $state('');
  let typedName = $state('');
  let texts = $state<Record<string, string>>({});
  let form = $state<'form' | 'raw'>('form');
  let rawText = $state('[]');
  let updateId = $state('');
  let fieldErrors = $state<Record<string, string>>({});
  let nameError = $state<string | undefined>();
  let rawError = $state<string | undefined>();
  let updateError = $state<string | undefined>();
  let validation = $state<Validation | undefined>();
  let result = $state.raw<Result | undefined>();
  /** True from a Signal whose outcome is unknown until the History settles it; `clear` keeps it. */
  let unsettledSignal = $state(false);
  let generation = 0;

  const source = $derived(inputs.source());
  const byName = $derived(!listsHandlers(source));
  const typed = $derived(checksArguments(source));
  const listed = $derived<Handler[]>(
    source.kind === 'manifest' || source.kind === 'metadata'
      ? source.handlers
      : [],
  );
  const ofKind = $derived(listed.filter((item) => item.kind === kind));
  const handler = $derived<Handler | undefined>(
    byName
      ? undefined
      : (ofKind.find((item) => item.name === handlerName) ?? ofKind[0]),
  );
  const name = $derived(byName ? typedName.trim() : (handler?.name ?? ''));
  // The form is drawn when the manifest names the fields and the person has not asked for raw JSON.
  const fields = $derived(typed ? handler?.fields : undefined);
  const usesForm = $derived(fields !== undefined && form === 'form');
  // A query with no schema takes no arguments; a typed handler with no fields asks for JSON.
  const takesJson = $derived(
    kind === 'query'
      ? typed && !byName && handler !== undefined && fields === undefined
      : !usesForm,
  );
  const heldBack = $derived.by<HeldBack | undefined>(() => {
    if (kind !== 'query' && inputs.closed()) return { reason: 'closed' };
    // A Signal whose outcome is unknown may already be recorded, and a second one carries a new
    // request ID Temporal cannot match to the first, so no Signal is sent until the History says.
    if (kind === 'signal' && unsettledSignal) return { reason: 'unconfirmed' };
    if (kind !== 'signal' && inputs.workers() === 'none')
      return { reason: 'no-worker' };
    if (kind !== 'query') {
      const blocked = inputs.blocked(kind, name === '' ? 'message' : name);
      if (blocked !== undefined) return { reason: 'capability', kind: blocked };
    }
    return undefined;
  });
  const canSend = $derived(
    heldBack === undefined && (byName || ofKind.length > 0),
  );

  function clear() {
    generation += 1;
    // An unsettled Signal's warning stays on screen until the History settles it.
    if (!(
      unsettledSignal &&
      result?.type === 'unknown' &&
      result.kind === 'signal'
    ))
      result = undefined;
    validation = undefined;
    fieldErrors = {};
    nameError = rawError = updateError = undefined;
  }

  const checkedOf = (): Checked =>
    typed
      ? usesForm || kind === 'query'
        ? 'manifest'
        : 'raw-skipped'
      : source.kind === 'metadata' && source.worker === 'answered'
        ? 'metadata'
        : 'unchecked';

  /** The arguments to send, or `undefined` when a check refused them (and said why). */
  function argumentsToSend(): MessageArguments | undefined {
    if (usesForm && fields !== undefined) {
      const checked = checkFields(fields, texts);
      if (!checked.ok) {
        fieldErrors = checked.problems;
        validation = { checked: 'manifest' };
        return undefined;
      }
      return { encoding: 'application', values: checked.values as never[] };
    }
    if (takesJson) {
      const problem = argumentsProblem(rawText);
      if (problem !== undefined) {
        rawError = problem;
        validation = { checked: 'raw' };
        return undefined;
      }
      return wireArguments(rawText);
    }
    return { encoding: 'application', values: [] };
  }

  async function newestBefore(): Promise<number | undefined> {
    try {
      const page = await inputs.transport().execute(readNewestHistory, {
        execution: inputs.execution(),
        pageSize: 30,
      });
      return newestEventId(page.entries);
    } catch {
      return undefined;
    }
  }

  async function observe(
    mine: number,
    wanted: Wanted,
    baseline: number | undefined,
  ) {
    const update = (observation: Observation) => {
      if (generation !== mine || result?.type !== 'sent') return;
      result = { ...result, observation };
    };
    if (baseline === undefined) return update({ state: 'unavailable' });
    for (const delay of [0, ...lookDelays]) {
      if (delay > 0) await sleep(delay);
      if (generation !== mine) return;
      try {
        const page = await inputs.transport().execute(readNewestHistory, {
          execution: inputs.execution(),
          pageSize: 30,
        });
        const found = findRecorded(page.entries, wanted, baseline);
        if (found !== undefined)
          return update({
            state: 'seen',
            eventId: found.eventId,
            eventType: found.type,
          });
      } catch {
        // A look that fails is a look that did not see it; the next one tries again.
      }
    }
    update({ state: 'not-seen' });
  }

  /**
   * Reads the History newest-first back to the event the message was sent after, following cursors
   * within a budget of twenty pages. `complete` is false when that interval could not be covered
   * (more History than the budget, or a page that failed), so a miss is never read as proof the
   * message was not recorded.
   */
  async function lookBack(
    wanted: Wanted,
    baseline: number,
  ): Promise<{
    found: ReturnType<typeof findRecorded>;
    complete: boolean;
    read: boolean;
  }> {
    let cursor: string | undefined;
    let read = false;
    for (let pages = 0; pages < 20; pages += 1) {
      let page;
      try {
        page = await inputs.transport().execute(readNewestHistory, {
          execution: inputs.execution(),
          pageSize: 30,
          ...(cursor === undefined ? {} : { cursor }),
        });
      } catch {
        return { found: undefined, complete: false, read };
      }
      read = true;
      const found = findRecorded(page.entries, wanted, baseline);
      if (found !== undefined) return { found, complete: true, read };
      const reached = page.entries.some(
        (event) => Number(event.eventId) <= baseline,
      );
      if (reached || page.cursor === undefined)
        return { found: undefined, complete: true, read };
      cursor = page.cursor;
    }
    return { found: undefined, complete: false, read };
  }

  /**
   * Looks in the run's History for a Signal whose outcome was unknown. Seen, it was recorded; not
   * seen in any of the looks, it was not. Either answer releases Send. A History that could not be
   * read settles nothing, so Send stays held.
   */
  async function settleSignal(wanted: Wanted, baseline: number | undefined) {
    // The warning this check settles, which a change of kind or handler keeps on screen.
    const shown = result;
    const settle = (recorded: 'seen' | 'not-seen' | 'unreadable') => {
      if (recorded !== 'unreadable') unsettledSignal = false;
      if (result === shown && result?.type === 'unknown')
        result = { ...result, recorded };
    };
    if (baseline === undefined) return settle('unreadable');
    let complete = false;
    for (const delay of [0, ...lookDelays]) {
      if (delay > 0) await sleep(delay);
      const looked = await lookBack(wanted, baseline);
      if (looked.found !== undefined) return settle('seen');
      complete = looked.complete;
    }
    // Only a look that covered everything since the Signal was sent can say it was not recorded.
    settle(complete ? 'not-seen' : 'unreadable');
  }

  async function lookOnce(
    wanted: Wanted,
    baseline: number | undefined,
  ): Promise<Extract<Result, { type: 'rejected' }>['recorded']> {
    if (baseline === undefined) return { state: 'unreadable' };
    const looked = await lookBack(wanted, baseline);
    if (looked.found !== undefined)
      return {
        state: 'found',
        eventId: looked.found.eventId,
        eventType: looked.found.type,
      };
    return looked.complete ? { state: 'none' } : { state: 'unreadable' };
  }

  async function readReceipt(
    execution: WorkflowExecution,
    id: string,
  ): Promise<ReceiptNote | { error: ReturnType<typeof detailOf> }> {
    try {
      const reading = await inputs.transport().execute(inspectWrite, {
        receipt: { operation: 'workflow.update', execution, updateId: id },
      });
      return reading.state === 'not-found' ? 'none-found' : reading.state;
    } catch (error) {
      if (
        error instanceof TemporalOperationError &&
        noReceiptStore.includes(error.detail.code)
      )
        return 'not-configured';
      // The store belongs to another principal: the host sends this caller's Update without one.
      if (
        error instanceof TemporalOperationError &&
        error.detail.code === 'FORBIDDEN'
      )
        return 'not-yours';
      return { error: detailOf(error) };
    }
  }

  async function sendQuery(args: MessageArguments, mine: number) {
    const asked = name;
    result = { type: 'querying', name: asked };
    try {
      const reading = await inputs.transport().execute(queryWorkflow, {
        execution: inputs.execution(),
        name: asked,
        arguments: args,
      });
      if (generation !== mine) return;
      result = {
        type: 'query',
        name: asked,
        answer: answerOf(reading.result),
        at: Date.now(),
      };
    } catch (error) {
      if (generation !== mine) return;
      result = { type: 'failed', kind: 'query', error: detailOf(error) };
    }
  }

  async function sendSignal(args: MessageArguments, mine: number) {
    const execution = inputs.execution();
    const asked = name;
    const requestId = crypto.randomUUID();
    const checked = checkedOf();
    const baseline = await newestBefore();
    if (generation !== mine) return;
    result = {
      type: 'sent',
      kind: 'signal',
      name: asked,
      requestId,
      updateId: undefined,
      checked,
      stage: 'sending',
      outcome: undefined,
      receipt: undefined,
      observation: { state: 'looking' },
    };
    try {
      await inputs
        .commands()
        .run(
          signalWorkflow,
          { execution, requestId, name: asked, arguments: args },
          execution,
          undefined,
          `Signal ${asked}`,
        );
    } catch (error) {
      // An unknown outcome is held whether or not the composer changed while the Signal was in
      // flight: the Signal may have been recorded, so no other Signal goes out until the History
      // says, and the warning shows even though the form it came from has moved on.
      if (
        error instanceof TemporalOperationError &&
        error.detail.code === 'UNKNOWN_OUTCOME'
      ) {
        result = {
          type: 'unknown',
          kind: 'signal',
          name: asked,
          updateId: undefined,
          code: error.detail.code,
          recorded: 'looking',
        };
        unsettledSignal = true;
        await settleSignal({ kind: 'signal', name: asked }, baseline);
        return;
      }
      if (generation !== mine) return;
      result = { type: 'failed', kind: 'signal', error: detailOf(error) };
      return;
    }
    if (generation !== mine || result?.type !== 'sent') return;
    result = { ...result, stage: 'accepted' };
    await observe(mine, { kind: 'signal', name: asked }, baseline);
  }

  async function sendUpdate(args: MessageArguments, mine: number) {
    const execution = inputs.execution();
    const asked = name;
    const id = updateId.trim();
    const checked = checkedOf();
    // The host keeps a receipt for each Update it sent, so a repeat is found before anything is
    // sent: an ID that already has one is refused here, and nothing leaves the page.
    const before = await readReceipt(execution, id);
    if (generation !== mine) return;
    if (typeof before === 'object') {
      result = { type: 'failed', kind: 'receipt', error: before.error };
      return;
    }
    if (before === 'accepted' || before === 'prepared') {
      result = {
        type: 'refused',
        reason: 'already-sent',
        updateId: id,
        local: before,
      };
      return;
    }
    const baseline = await newestBefore();
    if (generation !== mine) return;
    result = {
      type: 'sent',
      kind: 'update',
      name: asked,
      requestId: undefined,
      updateId: id,
      checked,
      stage: 'sending',
      outcome: undefined,
      receipt: before,
      observation: { state: 'looking' },
    };
    const recovery: RecoveryReceipt = {
      operation: 'workflow.update',
      execution,
      updateId: id,
    };
    let reading;
    try {
      reading = await inputs.commands().run(
        updateWorkflow,
        {
          execution,
          updateId: id,
          name: asked,
          arguments: args,
          waitFor: 'accepted',
        },
        execution,
        () => recovery,
        `Update ${asked}`,
      );
    } catch (error) {
      if (generation !== mine) return;
      if (error instanceof TemporalOperationError) {
        if (error.detail.code === 'CONFLICT') {
          result = {
            type: 'refused',
            reason: 'conflict',
            updateId: id,
            local: undefined,
          };
          return;
        }
        if (error.detail.code === 'UNKNOWN_OUTCOME') {
          result = {
            type: 'unknown',
            kind: 'update',
            name: asked,
            updateId: id,
            code: error.detail.code,
          };
          return;
        }
      }
      result = { type: 'failed', kind: 'update', error: detailOf(error) };
      return;
    }
    if (generation !== mine) return;
    if (reading.stage === 'completed' && reading.outcome.type === 'failure') {
      // A workflow that turns an Update down before accepting it leaves no event, and one that
      // accepts it and then fails leaves events, and the answer is the same shape. The History is
      // looked at once, so the page says which it was and does not assume.
      const recorded = await lookOnce(
        { kind: 'update', updateId: id },
        baseline,
      );
      if (generation !== mine) return;
      result = { type: 'rejected', name: asked, updateId: id, recorded };
      return;
    }
    const after =
      before === 'not-configured' || before === 'not-yours'
        ? before
        : await readReceipt(execution, id);
    if (generation !== mine || result?.type !== 'sent') return;
    result = {
      ...result,
      stage:
        reading.stage === 'completed'
          ? 'completed'
          : reading.stage === 'unknown'
            ? 'accepted'
            : reading.stage,
      outcome:
        reading.stage === 'completed' && reading.outcome.type === 'success'
          ? { state: 'completed', answer: answerOf(reading.outcome.payloads) }
          : { state: 'running' },
      receipt: typeof after === 'object' ? before : after,
    };
    await observe(mine, { kind: 'update', updateId: id }, baseline);
  }

  return {
    get kind() {
      return kind;
    },
    get handlerName() {
      return handlerName;
    },
    get typedName() {
      return typedName;
    },
    set typedName(next: string) {
      typedName = next;
      nameError = undefined;
    },
    get texts() {
      return texts;
    },
    setText(field: string, value: string) {
      texts[field] = value;
      fieldErrors = { ...fieldErrors, [field]: '' };
      validation = undefined;
    },
    get form() {
      return form;
    },
    set form(next: 'form' | 'raw') {
      form = next;
      clear();
    },
    get rawText() {
      return rawText;
    },
    set rawText(next: string) {
      rawText = next;
      rawError = undefined;
      validation = undefined;
    },
    get updateId() {
      return updateId;
    },
    set updateId(next: string) {
      updateId = next;
      updateError = undefined;
    },
    generateUpdateId() {
      updateId = `upd-${crypto.randomUUID().slice(0, 8)}`;
      updateError = undefined;
    },
    get fieldErrors() {
      return fieldErrors;
    },
    get nameError() {
      return nameError;
    },
    get rawError() {
      return rawError;
    },
    get updateError() {
      return updateError;
    },
    get validation() {
      return validation;
    },
    get result() {
      return result;
    },
    get source() {
      return source;
    },
    get byName() {
      return byName;
    },
    get typed() {
      return typed;
    },
    get ofKind() {
      return ofKind;
    },
    get handler() {
      return handler;
    },
    get name() {
      return name;
    },
    get fields() {
      return fields;
    },
    get usesForm() {
      return usesForm;
    },
    get takesJson() {
      return takesJson;
    },
    get heldBack() {
      return heldBack;
    },
    get canSend() {
      return canSend;
    },
    chooseKind(next: MessageKind) {
      if (next === kind) return;
      kind = next;
      handlerName = '';
      clear();
      inputs.onkind?.(next);
    },
    chooseHandler(next: string) {
      handlerName = next;
      clear();
    },
    /** The run closed, or the source changed: what was open is stale. */
    reset() {
      clear();
    },
    async send() {
      if (inputs.inert === true) return;
      // Held for an unsettled Signal: keep its warning on screen and send nothing.
      if (kind === 'signal' && unsettledSignal) return;
      if (result?.type === 'querying' || result?.type === 'sent') {
        if (result.type === 'querying') return;
        if (result.stage === 'sending') return;
      }
      generation += 1;
      const mine = generation;
      result = undefined;
      validation = undefined;
      fieldErrors = {};
      nameError = rawError = updateError = undefined;
      if (!canSend) return;
      if (name === '') {
        nameError = 'Enter the name of the handler';
        validation = { checked: 'name' };
        return;
      }
      if (kind === 'update' && updateId.trim() === '') {
        updateError = 'Update ID required';
        return;
      }
      const args = argumentsToSend();
      if (args === undefined) return;
      if (kind === 'query') await sendQuery(args, mine);
      else if (kind === 'signal') await sendSignal(args, mine);
      else await sendUpdate(args, mine);
    },
  };
}

export type Composer = ReturnType<typeof createComposer>;
