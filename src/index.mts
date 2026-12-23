import { Command } from 'commander';

import { importFrom, importFromSafe } from './lib.mts';

/*
Public authoring types: exported so consumers can annotate reusable command
objects, option lists, `setup()` handlers, and the `pkg` passed to `Cheetor`.
*/
export type Bin = string | Record<string, string> | undefined;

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

export type Cli = Command;

/**
Shared cell threaded through `build` so the action wrapper can record which
Commander `Command` actually handled the parse; `setup` reads it for `parsed`.
*/
type CommandSink = { command?: Command; hasSetupAction?: boolean };

export type Parsed = {
  name: string;
  args: string[];
  options: Record<string, unknown>;
};

export type Pkg = {
  bin?: Bin;
  homepage?: string;
  name?: string;
  repository?: string | { url?: string };
  version?: string;
};

function parseBin(bin: Bin, name: string): string | false {
  if (typeof bin === 'string' || !bin) {
    return name;
  }

  const bins = Object.keys(bin);

  if (bins.length !== 1) {
    return false;
  }

  return bins[0] as string;
}

function cheetorError(
  message: string,
  ErrorType: ErrorConstructor = TypeError,
): Error {
  return new ErrorType(`cheetor: ${message}`);
}

function assertString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string') {
    throw cheetorError(`${label} must be a string`);
  }
}

function assertOptionalString(value: unknown, label: string): void {
  if (value !== undefined) {
    assertString(value, label);
  }
}

function assertFunction(value: unknown, label: string): void {
  if (typeof value !== 'function') {
    throw cheetorError(`${label} must be a function`);
  }
}

function assertOptionalFunction(value: unknown, label: string): void {
  if (value !== undefined) {
    assertFunction(value, label);
  }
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

function repositoryText(repository: string): string {
  return repository.replace(/^git\+/, '').replace(/\.git$/, '');
}

function normalizeRepository(repository: string): string {
  const match =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git:\/\/github\.com\/|git@github\.com:|github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
      repository.trim().replace(/^git\+/, ''),
    );

  return match ? `https://github.com/${match[1]}` : '';
}

function normalizeLocation(value: string): string {
  try {
    return new URL(value).href.replace(/\/+$/, '');
  } catch {
    return value.replace(/\/+$/, '');
  }
}

function isSameLocation(left: string, right: string): boolean {
  return normalizeLocation(left) === normalizeLocation(right);
}

/*
Nested subcommands on top of Commander. Commander matches a real command tree and
already handles option inheritance: an ancestor's option can appear after a
subcommand token and is surfaced through `optsWithGlobals()`. So cheetor declares
each option only on its own command and adds no positional-options or
ancestor-option copying of its own — it stays a thin preset over the engine.
*/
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

class CommandBuilder implements SubcommandBuilder {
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
function toCommandBuilder(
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

function toParsed(cmd: Command, executed?: Command): Parsed {
  const leaf = executed ?? cmd;

  return {
    name: leaf.name(),
    args: [...leaf.args],
    options: { ...leaf.optsWithGlobals() },
  };
}

export class Cheetor {
  private cli: Promise<Cli>;

  private pending: Array<
    () => CommandBuilder | Promise<CommandBuilder | undefined> | undefined
  > = [];

  private sink: CommandSink = {};

  private parsed?: Promise<Parsed>;

  private started = false;

  homepage: string | undefined;

  repository: string;

  root: string | URL;

  site: string | undefined;

  version: string | undefined;

  constructor(pkg: Pkg, root: string | URL = import.meta.url) {
    if (typeof pkg !== 'object' || pkg === null) {
      throw cheetorError(
        'Cheetor constructor expects a parsed package.json object, not a path',
      );
    }

    this.root = root;

    const { bin, homepage, name = 'cheetor', version } = pkg;
    const { repository } = pkg;
    const repositoryUrl =
      typeof repository === 'string' ? repository : (repository?.url ?? '');

    this.homepage = homepage;
    this.version = version;
    this.repository = normalizeRepository(repositoryUrl);

    const cli = new Command(parseBin(bin, name) || name);

    if (version) {
      cli.version(version, '-v, --version', 'Display version number');
    }

    this.cli = Promise.resolve(cli);
  }

  private decorateHelp(cli: Command): void {
    const { homepage, repository, site = homepage, version } = this;
    const repositoryLabel = repositoryText(repository);
    const hasWebsite = Boolean(site && !isSameLocation(site, repositoryLabel));

    const footer: string[] = [];

    if (hasWebsite) {
      footer.push(`Website: ${site}`);
    }

    if (repositoryLabel) {
      footer.push(`Repository: ${repositoryLabel}`);
    }

    const footerText = footer.length > 0 ? `\n${footer.join('\n\n')}` : '';

    const visit = (cmd: Command): void => {
      cmd.helpOption('-h, --help', 'Display this message');

      // `after` help text is per-command (not inherited), so add it to each one.
      if (footerText) {
        cmd.addHelpText('after', footerText);
      }

      for (const child of cmd.commands) {
        visit(child);
      }
    };

    // `beforeAll` from the program is inherited by every subcommand's help, so
    // the version header is added just once on the root.
    if (version) {
      cli.addHelpText('beforeAll', `${cli.name()}/${version}\n`);
    }

    visit(cli);
  }

  private async prepare(cli: Cli, hasSetupAction: boolean): Promise<Parsed> {
    const nodes = await Promise.all(this.pending.map((load) => load()));
    const seen = new Set<string>();

    const loaded = nodes.filter(
      (node): node is CommandBuilder => node !== undefined,
    );

    for (const node of loaded) {
      if (seen.has(node.token)) {
        throw cheetorError(`duplicate command "${node.token}"`);
      }

      seen.add(node.token);
      node.build(cli, this.sink);
    }

    this.sink.hasSetupAction = hasSetupAction;
    this.decorateHelp(cli);

    // `parseAsync` awaits action handlers that return a promise, so async
    // commands complete before the returned promise (and the process) ends.
    await cli.parseAsync(process.argv);

    return toParsed(cli, this.sink.command);
  }

  private ensureConfigurable(): void {
    if (this.started) {
      throw cheetorError(
        'setup() has already been called; register commands and call config() before setup()',
      );
    }
  }

  config(func: (cli: Cli) => Cli): this {
    this.ensureConfigurable();
    assertFunction(func, 'config callback');
    this.cli = this.cli.then(func);

    return this;
  }

  command(
    name: string,
    description?: string,
    builder?: (node: SubcommandBuilder) => void,
  ): this;
  command(module: Module): this;
  command(
    target: unknown,
    description?: string,
    builder?: (node: SubcommandBuilder) => void,
    ...legacy: unknown[]
  ): this {
    this.ensureConfigurable();

    if (legacy.length > 0) {
      throw cheetorError(
        'yargs-style command(name, description, builder, handler) arguments are not supported; use command(name, description, (node) => { node.option(...).action(...) })',
      );
    }

    if (typeof target === 'string') {
      assertOptionalString(description, 'command description');
      assertOptionalFunction(builder, 'command builder');

      const child = new CommandBuilder(target, description);

      builder?.(child);

      this.pending.push(() => child);

      return this;
    }

    if (
      target === null ||
      (typeof target !== 'object' && typeof target !== 'function')
    ) {
      throw cheetorError(
        'command() expects a command name string or a module object',
      );
    }

    const node = toCommandBuilder(target as Module);

    if (node) {
      this.pending.push(() => node);
    }

    return this;
  }

  commandFrom(path: string): this {
    this.ensureConfigurable();
    assertString(path, 'command path');

    this.pending.push(() =>
      importFrom<Module>(path, String(this.root)).then((module) =>
        toCommandBuilder(module),
      ),
    );

    return this;
  }

  commandSafe(path: string): this {
    this.ensureConfigurable();
    assertString(path, 'command path');

    this.pending.push(async () => {
      const module = await importFromSafe<Module>(path, String(this.root));

      return module ? toCommandBuilder(module) : undefined;
    });

    return this;
  }

  commandSmart(func: () => Module | undefined): this {
    this.ensureConfigurable();
    assertFunction(func, 'command factory');

    this.pending.push(() => toCommandBuilder(func()));

    return this;
  }

  website(site: string): this {
    this.ensureConfigurable();
    assertString(site, 'website');
    this.site = site;

    return this;
  }

  setup(): Promise<Parsed>;
  setup<T>(action: (parsed: Parsed) => T): Promise<Awaited<T>>;
  setup<T>(action?: (parsed: Parsed) => T): Promise<Awaited<T> | Parsed> {
    this.started = true;
    this.parsed ??= this.cli.then((cli) =>
      this.prepare(cli, typeof action === 'function'),
    );

    return this.parsed.then((parsed): Awaited<T> | Parsed =>
      typeof action === 'function' ? (action(parsed) as Awaited<T>) : parsed,
    );
  }

  /**
  @deprecated Removed with the Commander migration; call `config()` with
  Commander hooks (`cli.hook('preAction', ...)`) instead.
  */
  middleware(..._args: unknown[]): never {
    throw cheetorError(
      'Cheetor.middleware() was removed; use config((cli) => cli.hook("preAction", ...)) instead',
      Error,
    );
  }
}
