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

export type Module = {
  command?: string;
  describe?: string;
  options?: readonly OptionSpec[];
  action?: (...args: unknown[]) => unknown;
};

/**
Shared cell threaded through `build` so the action wrapper can record which
Commander `Command` actually handled the parse; `setup` reads it for `parsed`.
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
  action(fn: (...args: unknown[]) => unknown): this;
  alias(name: string): this;
  description(text: string): this;
}

function assertConfig(
  config: unknown,
): asserts config is OptionConfig | undefined {
  if (config === undefined) {
    return;
  }

  if (config === null || typeof config !== 'object') {
    throw cheetorError('option config must be an object');
  }

  const unsupported = Object.keys(config).filter((key) => key !== 'default');

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported option config key(s): ${unsupported.join(', ')}; only "default" is supported`,
    );
  }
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
function callAction(
  fn: (...args: unknown[]) => unknown,
  args: unknown[],
): void | Promise<void> {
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

  private actionFn?: (...args: unknown[]) => unknown;

  private aliases: string[] = [];

  private children = new Map<string, CommandBuilder>();

  readonly token: string;

  constructor(rawName: string, description?: string) {
    this.rawName = rawName;
    this.token = rawName.trim().split(/\s+/, 1)[0] as string;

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
    const child = new CommandBuilder(name, description);

    this.adopt(child);

    return child;
  }

  alias(name: string): this {
    assertString(name, 'command alias');
    this.aliases.push(name);

    return this;
  }

  description(text: string): this {
    assertString(text, 'command description');
    this.ownDescription = text;

    return this;
  }

  option(name: string, description: string, config?: OptionConfig): this {
    assertString(name, 'option name');
    assertString(description, 'option description');

    if (!/^-\S/.test(name)) {
      throw cheetorError('option name must be a flag starting with "-"');
    }

    assertConfig(config);

    this.ownOptions.push(
      config ? [name, description, config] : [name, description],
    );

    return this;
  }

  action(fn: (...args: unknown[]) => unknown): this {
    assertFunction(fn, 'command action');
    this.actionFn = fn;

    return this;
  }

  /**
  Materialize this node (and its subtree) as a Commander command under `parent`.
  `sink` is a shared cell that records the `Command` whose action actually runs,
  so `Cheetor.setup` can read the executed command back without re-walking the
  tree (Commander's own dispatch is the single source of truth for what matched).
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
      sink.command = args.at(-1) as Command;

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

/**
Turn a `Module` into a detached command node, so module-style commands share
the single data-tree path (`build`) instead of a parallel one. Returns
undefined when the module has no usable `command` string.
*/
export function toCommandBuilder(
  module: Module | undefined,
): CommandBuilder | undefined {
  if (module === undefined) {
    return undefined;
  }

  if (
    module === null ||
    (typeof module !== 'object' && typeof module !== 'function')
  ) {
    throw cheetorError(
      'command() expects a command name string or a module object',
    );
  }

  if ('builder' in module || 'handler' in module) {
    throw cheetorError(
      'yargs-style module fields "builder"/"handler" are not supported; use "options"/"action"',
    );
  }

  if (typeof module.command !== 'string') {
    if (module.command !== undefined) {
      throw cheetorError(
        'module "command" must be a string; yargs-style command arrays/objects are not supported',
      );
    }

    return undefined;
  }

  const node = new CommandBuilder(module.command);

  if (module.describe !== undefined) {
    node.description(module.describe);
  }

  if (module.options !== undefined) {
    if (!Array.isArray(module.options)) {
      throw cheetorError('module "options" must be an array');
    }

    for (const spec of module.options) {
      if (!Array.isArray(spec) || spec.length < 2 || spec.length > 3) {
        throw cheetorError(
          'module option must be a [name, description, config?] tuple',
        );
      }

      node.option(spec[0], spec[1], spec[2]);
    }
  }

  if (module.action !== undefined) {
    node.action(module.action);
  }

  return node;
}
