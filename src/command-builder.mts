import { Command } from 'commander';

import {
  assertFunction,
  assertObject,
  assertOptionalFunction,
  assertOptionalString,
  assertString,
  cheetorError,
  isRecord,
} from './errors.mts';

export type OptionConfig = { default?: unknown };

export type OptionSpec =
  | readonly [name: string, description: string]
  | readonly [name: string, description: string, config: OptionConfig];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Action = (...args: any[]) => unknown;

export type Module = {
  command: string;
  describe?: string;
  options?: readonly OptionSpec[];
  action?: Action;
};

export type ModuleInput = Omit<Module, 'command'> & { command?: string };

/**
The public surface handed to a `builder` callback: only the fluent authoring
methods. The engine-lowering plumbing (`build`, `toCommandBuilder`, ...) stays
internal to cheetor so callers cannot drive the Commander construction directly
or be tripped by `command()` returning `this`.
*/
export interface SubcommandBuilder {
  command(
    name: string,
    description?: string,
    builder?: (node: SubcommandBuilder) => void,
  ): this;
  option(name: string, description: string, config?: OptionConfig): this;
  action(fn: Action): this;
  alias(name: string): this;
  description(text: string): this;
}

function assertConfig(
  config: unknown,
): asserts config is OptionConfig | undefined {
  if (config === undefined) {
    return;
  }

  assertObject(config, 'option config must be an object');

  const unsupported = Object.keys(config).filter((key) => key !== 'default');

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported option config key(s): ${unsupported.join(', ')}; only "default" is supported`,
    );
  }
}

const SHORT_FLAG = /^-[^-\s=<>[\]]$/;
const LONG_FLAG = /^--[^-\s=<>[\]][^\s=<>[\]]*$/;
const PLACEHOLDER = /^(?:<[^<>]+>|\[[^[\]]+\])$/;

function assertOptionFlag(flag: string): void {
  if (SHORT_FLAG.test(flag) || LONG_FLAG.test(flag)) {
    return;
  }

  if (/^--?[^\s-]/.test(flag)) {
    throw cheetorError(`malformed option flag "${flag}"`);
  }

  throw cheetorError('option name must be a flag starting with "-"');
}

function parseOptionFlags(name: string): string[] {
  const flags = name
    .trim()
    .split(/[ |,]+/)
    .filter((part) => !PLACEHOLDER.test(part));

  for (const flag of flags) {
    assertOptionFlag(flag);
  }

  if (flags.length === 0) {
    throw cheetorError('option name must be a flag starting with "-"');
  }

  return flags;
}

/*
cac took an option config object (`{ default }`); Commander takes the default
value as the third positional argument, so translate the spec before registering.
*/
function applyOption(cmd: Command, spec: OptionSpec): void {
  const [name, description, config] = spec;

  if (config?.default !== undefined) {
    cmd.addOption(cmd.createOption(name, description).default(config.default));

    return;
  }

  cmd.option(name, description);
}

/*
Normalize Commander's action args `(...positionals, options, command)` into the
shape cheetor exposes: `(...positionals, options)`. Commander's `Command`
instance is hidden so callers never depend on the engine. Options come from
`optsWithGlobals()` so a command sees the merged view of its own options plus
every ancestor's (Commander's native option inheritance), which is what makes
`cheetor parent sub --ancestor-flag` work without cheetor copying flags down the
tree itself. Returning the handler result lets setup()'s parseAsync() await
async actions before the process exits.
*/
function callAction(fn: Action, args: unknown[]): void | Promise<void> {
  const command = args.at(-1) as Command;
  const positionals = args.slice(0, -2);

  const result = fn(...positionals, command.optsWithGlobals());

  return result as void | Promise<void>;
}

/*
Nested subcommands on top of Commander. Commander matches a real command tree and
already handles option inheritance: an ancestor's option can appear after a
subcommand token and is surfaced through `optsWithGlobals()`. So cheetor declares
each option only on its own command and adds no positional-options or
ancestor-option copying of its own — it stays a thin preset over the engine.
*/
export class CommandBuilder implements SubcommandBuilder {
  private readonly nameAndArgs: string;

  private ownDescription: string;

  private ownOptions: OptionSpec[] = [];

  private ownFlags = new Set<string>();

  private actionFn?: Action;

  private aliases: string[] = [];

  private parent?: CommandBuilder;

  private children = new Map<string, CommandBuilder>();

  private readonly reservedFlags: ReadonlySet<string>;

  readonly token: string;

  constructor(
    rawName: string,
    description: string | undefined,
    reservedFlags: ReadonlySet<string>,
  ) {
    assertString(rawName, 'command name');
    assertOptionalString(description, 'command description');

    const parts = rawName.trim().split(/\s+/);

    this.token = parts[0] as string;
    this.nameAndArgs = parts.join(' ');
    this.reservedFlags = reservedFlags;
    this.ownDescription = description ?? '';

    if (!this.token) {
      throw cheetorError('command name must not be empty');
    }

    if (this.token.startsWith('-')) {
      throw cheetorError('command name must not start with "-"');
    }
  }

  private adopt(child: CommandBuilder): void {
    if (this.children.has(child.token)) {
      throw cheetorError(`duplicate command "${child.token}"`);
    }

    for (const sibling of this.children.values()) {
      if (sibling.aliases.includes(child.token)) {
        throw cheetorError(
          `command "${child.token}" conflicts with an alias of "${sibling.token}"`,
        );
      }
    }

    child.parent = this;
    this.children.set(child.token, child);
  }

  command(
    name: string,
    description?: string,
    builder?: (node: SubcommandBuilder) => void,
  ): this {
    const child = new CommandBuilder(name, description, this.reservedFlags);

    assertOptionalFunction(builder, 'command builder');
    this.adopt(child);
    builder?.(child);

    return this;
  }

  alias(name: string): this {
    assertString(name, 'command alias');

    if (!name.trim()) {
      throw cheetorError('command alias must not be empty');
    }

    if (/\s/.test(name)) {
      throw cheetorError('command alias must not contain whitespace');
    }

    if (name.startsWith('-')) {
      throw cheetorError('command alias must not start with "-"');
    }

    if (name === this.token) {
      throw cheetorError(
        `command alias "${name}" must differ from the command name`,
      );
    }

    if (this.aliases.includes(name)) {
      throw cheetorError(`duplicate command alias "${name}"`);
    }

    if (this.parent) {
      const siblings = this.parent.children
        .values()
        .filter((sibling) => sibling !== this)
        .toArray();

      for (const sibling of siblings) {
        if (sibling.token === name) {
          throw cheetorError(
            `command alias "${name}" conflicts with command "${sibling.token}"`,
          );
        }

        if (sibling.aliases.includes(name)) {
          throw cheetorError(`duplicate command alias "${name}"`);
        }
      }
    }

    this.aliases.push(name);

    return this;
  }

  aliasList(): string[] {
    return [...this.aliases];
  }

  description(text: string): this {
    assertString(text, 'command description');
    this.ownDescription = text;

    return this;
  }

  option(name: string, description: string, config?: OptionConfig): this {
    assertString(name, 'option name');
    assertString(description, 'option description');

    const flags = parseOptionFlags(name);
    const seenFlags = new Set<string>();
    let shortCount = 0;

    for (const flag of flags) {
      if (this.reservedFlags.has(flag)) {
        throw cheetorError(`option flag "${flag}" is reserved`);
      }

      if (seenFlags.has(flag) || this.ownFlags.has(flag)) {
        throw cheetorError(`duplicate option flag "${flag}"`);
      }

      if (SHORT_FLAG.test(flag)) {
        shortCount += 1;
      }

      seenFlags.add(flag);
    }

    if (flags.length > 2 || shortCount > 1) {
      throw cheetorError(
        'option name must define at most two flags, including at most one short flag',
      );
    }

    assertConfig(config);

    for (const flag of flags) {
      this.ownFlags.add(flag);
    }

    this.ownOptions.push(
      config ? [name, description, config] : [name, description],
    );

    return this;
  }

  action(fn: Action): this {
    assertFunction(fn, 'command action');
    this.actionFn = fn;

    return this;
  }

  /**
  Materialize this node (and its subtree) as a Commander command under `parent`.
  Commander's own dispatch is the single source of truth for what matched.
  */
  build(parent: Command, hasSetupAction: boolean): Command {
    const cmd = parent
      .command(this.nameAndArgs)
      .description(this.ownDescription);

    cmd.helpOption('-h, --help', 'Display this message');

    for (const alias of this.aliases) {
      cmd.alias(alias);
    }

    for (const spec of this.ownOptions) {
      applyOption(cmd, spec);
    }

    for (const child of this.children.values()) {
      child.build(cmd, hasSetupAction);
    }

    cmd.action((...args: unknown[]): void | Promise<void> => {
      if (this.actionFn) {
        return callAction(this.actionFn, args);
      }

      if (this.children.size > 0) {
        const names = this.children.keys().toArray().join(', ');

        process.stderr.write(`Available subcommands: ${names}\n`);

        return;
      }

      if (!hasSetupAction) {
        cmd.outputHelp();
      }
    });

    return cmd;
  }
}

function moduleSource(
  module: ModuleInput | undefined,
): ModuleInput | undefined {
  if (
    !isRecord(module) ||
    module.command !== undefined ||
    !('default' in module)
  ) {
    return module;
  }

  return module.default as ModuleInput | undefined;
}

const MODULE_FIELDS = new Set(['command', 'describe', 'options', 'action']);
const NAMESPACE_FIELDS = new Set([...MODULE_FIELDS, 'default']);

/**
Turn a `Module` into a detached command node, so module-style commands share
the single data-tree path (`build`) instead of a parallel one. Returns
undefined when the module has no usable `command` string. Imported module
namespaces may also carry Node's runtime `default` export alongside named fields.
*/
export function toCommandBuilder(
  module: ModuleInput | undefined,
  reservedFlags: ReadonlySet<string>,
  isNamespace = false,
): CommandBuilder | undefined {
  const source = moduleSource(module);

  if (source === undefined) {
    return undefined;
  }

  if (!isRecord(source)) {
    throw cheetorError(
      'command() expects a command name string or a module object',
    );
  }

  if ('builder' in source || 'handler' in source) {
    throw cheetorError(
      'yargs-style module fields "builder"/"handler" are not supported; use "options"/"action"',
    );
  }

  if (typeof source.command !== 'string') {
    if (source.command !== undefined) {
      throw cheetorError(
        'module "command" must be a string; yargs-style command arrays/objects are not supported',
      );
    }

    return undefined;
  }

  const allowedFields = isNamespace ? NAMESPACE_FIELDS : MODULE_FIELDS;
  const unsupported = Object.keys(source).filter(
    (key) => !allowedFields.has(key),
  );

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported module field(s): ${unsupported.join(', ')}`,
    );
  }

  const node = new CommandBuilder(
    source.command,
    source.describe,
    reservedFlags,
  );

  if (source.options !== undefined) {
    if (!Array.isArray(source.options)) {
      throw cheetorError('module "options" must be an array');
    }

    for (const spec of source.options) {
      if (!Array.isArray(spec) || spec.length < 2 || spec.length > 3) {
        throw cheetorError(
          'module option must be a [name, description, config?] tuple',
        );
      }

      node.option(spec[0], spec[1], spec[2]);
    }
  }

  if (source.action !== undefined) {
    node.action(source.action);
  }

  return node;
}
