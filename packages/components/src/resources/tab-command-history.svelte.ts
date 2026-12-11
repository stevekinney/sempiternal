import { recoveryReceiptSchema } from 'sempiternal-web';
import type { RecoveryReceipt } from 'sempiternal-web';

/** What this tab remembers about a command it sent, for the commands no host receipt covers. */
export type TabCommand = {
  id: string;
  /** Milliseconds since the epoch, when the command was sent. */
  at: number;
  connectionId: string;
  namespace?: string;
  /** The gateway operation id, such as `workflow.terminate`. */
  operation: string;
  title: string;
  status: 'pending' | 'success' | 'error';
  error?: {
    code: string;
    outcome: string;
    retry: string;
    message: string;
  };
  /** The identity `receipt.reconcile` needs, when the command has one. */
  receipt?: RecoveryReceipt;
};

/** The sessionStorage key, which is per tab, so another browser tab never sees these commands. */
export const tabCommandHistoryKey = 'temporal-ui:command-history';
const maximumCommands = 100;

function isTabCommand(value: unknown): value is TabCommand {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.at !== 'number' ||
    typeof candidate.connectionId !== 'string' ||
    typeof candidate.operation !== 'string' ||
    typeof candidate.title !== 'string' ||
    !['pending', 'success', 'error'].includes(String(candidate.status))
  )
    return false;
  if (candidate.status === 'error') {
    const error = candidate.error as Record<string, unknown> | undefined;
    if (
      typeof error !== 'object' ||
      error === null ||
      typeof error.code !== 'string' ||
      typeof error.outcome !== 'string' ||
      typeof error.retry !== 'string' ||
      typeof error.message !== 'string'
    )
      return false;
  }
  return (
    candidate.receipt === undefined ||
    recoveryReceiptSchema.safeParse(candidate.receipt).success
  );
}

function readStored(): TabCommand[] {
  try {
    const raw = globalThis.sessionStorage?.getItem(tabCommandHistoryKey);
    if (raw === null || raw === undefined) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTabCommand) : [];
  } catch {
    return [];
  }
}

function writeStored(commands: readonly TabCommand[]): void {
  try {
    globalThis.sessionStorage?.setItem(
      tabCommandHistoryKey,
      JSON.stringify(commands),
    );
  } catch {
    // Storage can be blocked or full. The history then lasts only until the page unloads.
  }
}

let commands = $state.raw<readonly TabCommand[]>([]);
let loaded = false;

/** Merges what this tab stored with what is already held. */
function mergeStored(): void {
  loaded = true;
  const stored = readStored();
  const known = new Set(commands.map((command) => command.id));
  commands = [...stored.filter((entry) => !known.has(entry.id)), ...commands];
}

/** Reads storage before the first write, which would otherwise replace the stored history. */
function ensureLoaded(): void {
  if (!loaded) mergeStored();
}

/**
 * The current tab's command history. It is the page's "Kept by this app" source: a command that
 * has no host receipt is remembered here, and only here. Call `load` once in the browser, because
 * the server renders without it.
 */
export const tabCommandHistory = {
  get commands(): readonly TabCommand[] {
    return commands;
  },
  /** Reads what this tab stored, merging with anything recorded before the read. */
  load(): void {
    mergeStored();
  },
  /** Adds a command, or replaces the one with the same id as it moves from pending to its outcome. */
  record(command: TabCommand): void {
    ensureLoaded();
    commands = [
      ...commands.filter((entry) => entry.id !== command.id),
      command,
    ].slice(-maximumCommands);
    writeStored(commands);
  },
  clear(): void {
    commands = [];
    writeStored(commands);
  },
};
