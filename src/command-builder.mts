import { Command } from 'commander';

import {
  assertFunction,
  assertOptionalFunction,
  assertOptionalString,
  assertString,
  cheetorError,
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
Shared cell threaded through `build` so actions can read setup state; the
`Command` that actually handled parsing is recorded by Commander's `preAction`
hook and read by `setup` for `parsed`.
*/
export type CommandSink = { command?: Command; hasSetupAction?: boolean };

/**
The public surface handed to a `builder` callback: only the fluent authoring
methods. The engine-lowering plumbing (`build`, `createChild`, `toCommandBuilder`,
...) stays internal to cheetor so callers cannot drive the Commander
construction directly or be tripped by `command()` returning `this`.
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

  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw cheetorError('option config must be an object');
  }

  const unsupported = Object.keys(config).filter((key) => key !== 'default');

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported option config key(s): ${unsupported.join(', ')}; only "default" is supported`,
    );
  }
}

const SHORT_FLAG = /^-[^-]$/;
const LONG_FLAG = /^--[^-]/;
const PLACEHOLDER = /^(?:<[^<>]+>|\[[^[\]]+\])$/;

function parseOptionFlags(name: string): string[] {
  return name
    .trim()
    .split(/[ |,]+/)
    .filter((part) => !PLACEHOLDER.test(part))
    .map((part) => part.split('=', 1)[0] as string);
}

/*
cac took an option config object (`{ default }`); Commander takes the default
value as the third positional argument, so translate the spec before registering.
*/
function applyOption(cmd: Command, spec: OptionSpec): void {
  const [name, description, config] = spec;

  if (config && config.default !== undefined) {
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
  private rawName: string;

  private ownDescription = '';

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
    this.rawName = rawName.trim();
    this.reservedFlags = reservedFlags;
    this.token = this.rawName.split(/\s+/, 1)[0] as string;

    if (!this.token) {
      throw cheetorError('command name must not be empty');
    }

    if (this.token.startsWith('-')) {
      throw cheetorError('command name must not start with "-"');
    }

    if (description) {
      this.ownDescription = description;
    }
  }

  private get argSpec(): string {
    return this.rawName.split(/\s+/).slice(1).join(' ');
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

  childList(): CommandBuilder[] {
    return this.children.values().toArray();
  }

  command(
    name: string,
    description?: string,
    builder?: (node: SubcommandBuilder) => void,
  ): this {
    assertString(name, 'command name');
    assertOptionalString(description, 'command description');
    assertOptionalFunction(builder, 'command builder');

    const child = this.createChild(name, description);
    builder?.(child);

    return this;
  }

  createChild(name: string, description?: string): CommandBuilder {
    const child = new CommandBuilder(name, description, this.reservedFlags);

    this.adopt(child);

    return child;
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
      const siblings = this.parent
        .childList()
        .filter((sibling) => sibling !== this);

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

    if (flags.length === 0) {
      throw cheetorError('option name must be a flag starting with "-"');
    }

    for (const flag of flags) {
      if (!LONG_FLAG.test(flag) && !SHORT_FLAG.test(flag)) {
        if (/^--?[^\s-]/.test(flag)) {
          throw cheetorError(`malformed option flag "${flag}"`);
        }

        throw cheetorError('option name must be a flag starting with "-"');
      }
    }

    const seenFlags = new Set<string>();

    for (const flag of flags) {
      if (this.reservedFlags.has(flag)) {
        throw cheetorError(`option flag "${flag}" is reserved`);
      }

      if (seenFlags.has(flag) || this.ownFlags.has(flag)) {
        throw cheetorError(`duplicate option flag "${flag}"`);
      }

      seenFlags.add(flag);
    }

    const shortCount = flags.filter((flag) => SHORT_FLAG.test(flag)).length;

    if (flags.length > 2 || shortCount > 1) {
      throw cheetorError(
        'option name must define at most two flags, including at most one short flag',
      );
    }

    assertConfig(config);

    for (const flag of seenFlags) {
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
  `sink` carries setup state to the action wrapper; Commander's own dispatch is
  the single source of truth for what matched.
  */
  build(parent: Command, sink: CommandSink): Command {
    const nameAndArgs = this.argSpec
      ? `${this.token} ${this.argSpec}`
      : this.token;

    const cmd = parent.command(nameAndArgs).description(this.ownDescription);

    for (const alias of this.aliases) {
      cmd.alias(alias);
    }

    for (const spec of this.ownOptions) {
      applyOption(cmd, spec);
    }

    for (const child of this.childList()) {
      child.build(cmd, sink);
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

      if (!sink.hasSetupAction) {
        cmd.outputHelp();
      }
    });

    return cmd;
  }
}

function moduleSource(
  module: ModuleInput | undefined,
): ModuleInput | undefined {
  if (module === null || typeof module !== 'object') {
    return module;
  }

  if (module.command !== undefined || !('default' in module)) {
    return module;
  }

  return (module as { default?: ModuleInput }).default;
}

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

  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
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

  const allowedFields = new Set(['command', 'describe', 'options', 'action']);

  if (isNamespace) {
    allowedFields.add('default');
  }

  const unsupported = Object.keys(source).filter(
    (key) => !allowedFields.has(key),
  );

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported module field(s): ${unsupported.join(', ')}`,
    );
  }

  const node = new CommandBuilder(source.command, undefined, reservedFlags);

  if (source.describe !== undefined) {
    node.description(source.describe);
  }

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
