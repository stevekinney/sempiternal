import { parseArgs } from 'node:util';
import { operatorCatalog } from './operator-catalog.js';
import type { CommandEntry } from './operator-catalog.js';
import {
  authorizationFlags,
  codecFlags,
  developmentFlags,
  operatorFlags,
  replayFlags,
  serverFlags,
  uiFlags,
} from './operator-flags.js';

const flags = {
  ...operatorFlags,
  ...serverFlags,
  ...uiFlags,
  ...codecFlags,
  ...authorizationFlags,
  ...developmentFlags,
  ...replayFlags,
  json: { type: 'boolean' },
} as const;

const flagDescriptions: Record<string, string> = {
  address: 'Temporal gRPC endpoint. Default 127.0.0.1:7233.',
  arguments: 'JSON array of Workflow arguments.',
  cluster: 'Authorize connection-scoped operations.',
  context: 'Connection identifier. Default local.',
  input: 'Inline operation input as JSON.',
  'include-queue-diagnosis':
    'Include a bounded Task Queue diagnosis in an incident capture.',
  module: 'Path to a trusted configuration module.',
  namespace: 'Temporal namespace. Default default.',
  output: 'Use json for a single report or ndjson with a status watch.',
  watch: 'Sample project status repeatedly and write NDJSON.',
  'watch-samples': 'Stop after 1 to 120 status samples. Default 10.',
  'watch-interval-ms':
    'Wait 100 to 60000 milliseconds between status samples. Default 1000.',
  profile: 'Name of a connection profile.',
  'profiles-file': 'Path to a JSON connection profile file.',
  'request-file': 'Read JSON input from a file or use - for stdin.',
  'request-id': 'Stable request ID for Workflow Start.',
  'run-id': 'Exact Workflow Run ID.',
  'task-queue': 'Workflow Task Queue.',
  'task-type':
    'Select workflow, activity, or nexus; the default covers workflow and activity.',
  'sample-interval-ms':
    'Collect two observations 100 to 10000 milliseconds apart. Omit for one snapshot.',
  timeout:
    'Operation deadline, such as 15s. The host caps it at 30s by default.',
  tls: 'Use TLS with system trust.',
  'workflow-id': 'Workflow ID.',
  'workflow-type': 'Registered Workflow type for Workflow Start.',
  'shutdown-on-stdin-close': 'Stop when the parent closes stdin.',
  'allow-origin': 'Allow this browser origin. Repeat for additional origins.',
  'artifacts-directory': 'Private directory for verified artifact transfers.',
  'archive-directory':
    'Enable local History and Visibility archival in this directory.',
  'callback-port':
    'Loopback port for the OIDC callback. Default 0 chooses a free port.',
  'cluster-name': 'Replication cluster name. Default active.',
  'codec-bearer-token-file':
    'Read a credential for the configured Codec Server.',
  'codec-endpoint': 'Base URL of a trusted Codec Server.',
  'codec-key-file': 'Start a Codec Server using a 32-byte AES key.',
  'codec-module': 'Start a Codec Server from a trusted module.',
  'codec-port':
    'Accompanying Codec Server port. Default 0 chooses a free port.',
  database: 'SQLite file. The default uses a temporary database.',
  'dynamic-config-file': 'Temporal dynamic configuration YAML file.',
  'dynamic-config-value':
    'Repeatable inline Temporal YAML assignment, KEY=VALUE.',
  'global-namespaces': 'Enable global namespaces.',
  'initial-failover-version': 'Cluster failover version. Default 1.',
  'jwks-file': 'Enable JWT authentication using this public JWKS file.',
  'native-executable': 'Path to the embedded Temporal executable.',
  'persistence-config':
    'Temporal persistence YAML for an existing external database.',
  'ui-codec-endpoint':
    'Base URL of a trusted Codec Server for the Temporal UI.',
  'oidc-config': 'OIDC provider settings YAML for the standalone Temporal UI.',
  'public-origin':
    'https origin that browsers reach the standalone Temporal UI at through ingress. Default its loopback URL.',
  'mcp-temporal-token-file':
    'Separate upstream JWT file for the embedded MCP listener.',
  'ui-oidc-config': 'OIDC provider settings YAML for the Temporal UI.',
  'ui-port': 'Loopback port for the Temporal UI. Default 0 disables the UI.',
  'views-directory': 'Enable saved view storage in this host directory.',
};

function findCommand(commands: CommandEntry[], path: string) {
  return commands.find(
    (command) =>
      command.path === path || command.contract?.descriptor.id === path,
  );
}

function subcommands(commands: CommandEntry[], parent: string) {
  const prefix = parent ? `${parent} ` : '';
  return [
    ...new Set(
      commands
        .filter(({ path }) => path.startsWith(prefix) && path !== parent)
        .map(({ path }) => path.slice(prefix.length).split(' ')[0]!),
    ),
  ];
}

function syntax(schema: CommandEntry['contract']) {
  const required = schema?.inputSchema.required;
  return Array.isArray(required) && required.length
    ? required.join(', ')
    : 'See the input schema for required fields and alternatives.';
}

function scope(operationId: string) {
  if (operationId.startsWith('host.'))
    return 'Host preset. Grant connection scope with --cluster.';
  if (operationId === 'history.compare') return 'Local artifact inputs.';
  if (
    operationId.startsWith('cluster.') ||
    operationId.startsWith('server.') ||
    operationId.startsWith('nexus-endpoint.') ||
    operationId === 'namespace.list'
  )
    return 'Connection. Grant it with --cluster.';
  return 'Authorized namespace and operation target.';
}

function renderHelp(
  command: CommandEntry | undefined,
  children: string[],
  path: string,
  related: string[],
) {
  const parts = [
    `Usage: sempiternal${path ? ` ${path}` : ''}${children.length ? ' <command>' : ''} [options]`,
  ];
  if (command) {
    parts.push('', command.purpose);
    if (command.contract) {
      const { descriptor } = command.contract;
      parts.push(
        '',
        `Operation: ${descriptor.id}`,
        `Required JSON fields: ${syntax(command.contract)}`,
        `Output: JSON operation envelope with ${descriptor.outputSchemaId} on success.`,
        `Effect: ${descriptor.behavior}. Idempotency: ${descriptor.idempotency}.`,
        `Scope: ${scope(descriptor.id)}`,
        `Authorization: ${descriptor.authorizationAction} for the input target.`,
        `Capability: ${descriptor.capability}.`,
        `Contract: sempiternal schema get ${descriptor.id}`,
      );
    }
    if (command.requirement) parts.push('', command.requirement);
    if (command.example) parts.push('', `Example: ${command.example}`);
  }
  if (children.length) parts.push('', `Commands: ${children.join(', ')}`);
  else if (related.length)
    parts.push('', `Related commands: ${related.join(', ')}`);
  const options = command?.flags ?? [];
  if (options.length) {
    parts.push(
      '',
      'Options:',
      ...options.map((option) => {
        const name = option.slice(2);
        const flag = flags[name as keyof typeof flags];
        const description =
          command?.path === 'server start' && name === 'namespace'
            ? 'Provision this namespace. Repeat for additional namespaces. Default default.'
            : name === 'port' && command?.path === 'server start'
              ? 'Loopback gRPC port. Default 7233. Use 0 to choose a free port.'
              : name === 'port' && command?.path === 'codec start'
                ? 'Loopback HTTP port. Default 8081. Use 0 to choose a free port.'
                : flagDescriptions[name];
        return `  ${option}${flag?.type === 'string' ? ' VALUE' : ''}${description ? `  ${description}` : ''}`;
      }),
    );
  }
  return parts.join('\n');
}

function completionEntries(commands: CommandEntry[]) {
  const entries = new Map<string, Set<string>>([['', new Set()]]);
  const add = (key: string, values: readonly string[]) => {
    const entry = entries.get(key) ?? new Set();
    for (const value of values) entry.add(value);
    entries.set(key, entry);
  };
  for (const command of commands) {
    const parts = command.path.split(' ');
    for (const [index, word] of parts.entries())
      add(parts.slice(0, index).join(' '), [word]);
    add(command.path, [...command.flags, '--help']);
    if (command.contract) {
      add('', [command.contract.descriptor.id]);
      add(command.contract.descriptor.id, [...command.flags, '--help']);
      add('schema get', [command.contract.descriptor.id]);
    }
  }
  add('completion', ['bash', 'zsh', 'fish', 'powershell']);
  return entries;
}

function shellCompletions(shell: string, commands: CommandEntry[]) {
  const entries = completionEntries(commands);
  const valueFlags = Object.entries(flags).flatMap(([name, flag]) =>
    flag.type === 'string' ? [`--${name}`] : [],
  );
  const skipOptions = `case "$word" in
      --*=*) continue ;;
      ${valueFlags.join('|')}) ((i++)); continue ;;
      -*) continue ;;
    esac`;
  const shellCase = [...entries]
    .map(
      ([path, matches]) =>
        `    '${path}') candidates='${[...matches].join(' ')}' ;;`,
    )
    .join('\n');
  const powershellQuote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const powershellCases = [...entries]
    .map(
      ([path, matches]) =>
        `    ${powershellQuote(path)} { @(${[...matches]
          .map(powershellQuote)
          .join(', ')}) }`,
    )
    .join('\n');
  const powershellValueFlags = valueFlags.map(powershellQuote).join(', ');
  switch (shell) {
    case 'bash':
      return `_sempiternal_complete() {
  local key="" candidates="" word i
  for ((i=1; i<COMP_CWORD; i++)); do
    word="\${COMP_WORDS[i]}"
    ${skipOptions}
    key="\${key:+$key }$word"
  done
  case "$key" in
${shellCase}
  esac
  COMPREPLY=( $(compgen -W "$candidates" -- "\${COMP_WORDS[COMP_CWORD]}") )
}
complete -F _sempiternal_complete sempiternal
`;
    case 'zsh':
      return `#compdef sempiternal
_sempiternal_complete() {
  local key="" candidates="" word
  local -i i
  for ((i=2; i<CURRENT; i++)); do
    word="\${words[i]}"
    ${skipOptions}
    key="\${key:+$key }$word"
  done
  case "$key" in
${shellCase}
  esac
  compadd -Q -- \${=candidates}
}
compdef _sempiternal_complete sempiternal
`;
    case 'fish':
      return `function __sempiternal_candidates
    set -l key
    set -l words (commandline -opc)
    set -l skip_value 0
    for word in $words[2..-1]
        if test $skip_value -eq 1
            set skip_value 0
            continue
        end
        if contains -- $word ${valueFlags.join(' ')}
            set skip_value 1
            continue
        end
        string match -q -- '-*' $word; and continue
        set -a key $word
    end
    switch (string join ' ' $key | string collect -a)
${[...entries].map(([path, matches]) => `        case '${path}'\n            printf '%s\\n' ${[...matches].join(' ')}`).join('\n')}
    end
end
complete -c sempiternal -f -a '(__sempiternal_candidates)'
`;
    case 'powershell':
      return `$valueFlags = @(${powershellValueFlags})
Register-ArgumentCompleter -Native -CommandName sempiternal -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $elements = @($commandAst.CommandElements | Select-Object -Skip 1)
    $key = [System.Collections.Generic.List[string]]::new()
    for ($index = 0; $index -lt $elements.Count - 1; $index++) {
        $word = $elements[$index].Extent.Text
        if ($word -match '^--[^=]+=') { continue }
        if ($valueFlags -contains $word) { $index++; continue }
        if ($word.StartsWith('-')) { continue }
        $key.Add($word)
    }
    $lookup = $key -join ' '
    $candidates = switch ($lookup) {
${powershellCases}
        default { @() }
    }
    foreach ($candidate in $candidates) {
        if ($candidate -like "$wordToComplete*") {
            [System.Management.Automation.CompletionResult]::new(
                $candidate,
                $candidate,
                [System.Management.Automation.CompletionResultType]::ParameterName,
                $candidate
            )
        }
    }
}
`;
    default:
      throw new Error(
        'Specify bash, zsh, fish, or powershell for shell completion.',
      );
  }
}

/** Handle built-in discovery before resolving a profile or a trusted extension. */
export async function runOfflineDiscovery(args: string[]) {
  const noArguments = args.length === 0;
  const request = args[0];
  const discovery =
    noArguments ||
    request === 'help' ||
    request === 'completion' ||
    (request === 'schema' && ['list', 'get'].includes(args[1] ?? '')) ||
    (request === 'mcp' && args[1] === 'tools') ||
    args
      .slice(0, args.indexOf('--') === -1 ? args.length : args.indexOf('--'))
      .some((argument) => argument === '--help' || argument === '-h');
  if (!discovery) return false;
  const { values, positionals } = parseArgs({
    args,
    options: flags,
    strict: false,
    allowPositionals: true,
    allowNegative: true,
  });
  const commands = await operatorCatalog();
  const writeJson = (value: unknown) =>
    process.stdout.write(JSON.stringify(value) + '\n');
  const [group, action, ...target] = positionals;
  if (values.help || group === 'help' || !group) {
    if (group === 'help' && action === 'search' && !values.help) {
      const query = target.join(' ').toLowerCase();
      if (!query)
        throw new Error('Specify a command or keyword to search for.');
      const matches = commands.filter(({ path, purpose, flags }) =>
        [path, purpose, ...flags].some((value) =>
          value.toLowerCase().includes(query),
        ),
      );
      if (values.json)
        writeJson(
          matches.map(({ contract, ...entry }) => ({
            ...entry,
            operationId: contract?.descriptor.id,
          })),
        );
      else if (matches.length)
        process.stdout.write(
          matches.map(({ path, purpose }) => `${path}  ${purpose}`).join('\n') +
            '\n',
        );
      else process.stdout.write('No matching commands.\n');
      return true;
    }
    const path = (
      group === 'help' && !values.help ? positionals.slice(1) : positionals
    ).join(' ');
    const command = findCommand(commands, path);
    const canonical = command?.path ?? path;
    const children = subcommands(commands, canonical);
    if (path && !command && !children.length)
      throw new Error(`Unknown Temporal command: ${path}`);
    if (values.json)
      writeJson({
        version: 1,
        path: canonical,
        command,
        children,
        ...(path
          ? {}
          : {
              commands: commands.map(({ contract, ...entry }) => ({
                ...entry,
                operationId: contract?.descriptor.id,
              })),
            }),
      });
    else {
      const family = canonical.split(' ').slice(0, -1).join(' ');
      const related = family
        ? subcommands(commands, family)
            .map((child) => `${family} ${child}`)
            .filter((related) => related !== canonical)
            .slice(0, 3)
        : [];
      process.stdout.write(
        renderHelp(command, children, canonical, related) + '\n',
      );
    }
    return true;
  }
  if (group === 'completion') {
    if (!action || target.length)
      throw new Error(
        'Specify bash, zsh, fish, or powershell for shell completion.',
      );
    process.stdout.write(shellCompletions(action, commands));
  } else if (group === 'mcp') {
    if (target.length) throw new Error('Usage: sempiternal mcp tools');
    writeJson(
      commands.flatMap(({ mcpTool, contract, requirement }) =>
        mcpTool && contract
          ? [{ tool: mcpTool, descriptor: contract.descriptor, requirement }]
          : [],
      ),
    );
  } else if (action === 'list') {
    if (target.length) throw new Error('Usage: sempiternal schema list');
    writeJson(
      commands.flatMap(({ contract }) =>
        contract ? [{ descriptor: contract.descriptor }] : [],
      ),
    );
  } else {
    const command = findCommand(commands, target.join(' '));
    if (!command?.contract)
      throw new Error(
        'Specify a known operation ID. Run sempiternal schema list to discover operations.',
      );
    writeJson(command.contract);
  }
  return true;
}
