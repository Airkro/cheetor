import { Command } from 'commander';

import {
  CommandBuilder,
  type CommandSink,
  type Module,
  type ModuleInput,
  type SubcommandBuilder,
  toCommandBuilder,
} from './command-builder.mts';
import {
  assertFunction,
  assertOptionalFunction,
  assertOptionalString,
  assertString,
  cheetorError,
} from './errors.mts';
import { assertDirectoryRoot, importFrom, importFromSafe } from './lib.mts';
import {
  type Bin,
  assertBin,
  isSameLocation,
  normalizeRepository,
  parseBin,
  repositoryText,
} from './metadata.mts';

export type Cli = Command;

export type Parsed = {
  name: string;
  args: string[];
  options: Record<string, unknown>;
};

export type SetupOptions = {
  argv?: readonly string[];
};

export type Pkg = {
  bin?: Bin;
  homepage?: string;
  name?: string;
  repository?: string | { url?: string };
  version?: string;
};

function toParsed(cmd: Command, executed?: Command): Parsed {
  const leaf = executed ?? cmd;

  return {
    name: leaf.name(),
    args: [...leaf.args],
    options: { ...leaf.optsWithGlobals() },
  };
}

function assertSetupOptions(
  options: unknown,
): asserts options is SetupOptions | undefined {
  if (options === undefined) {
    return;
  }

  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options)
  ) {
    throw cheetorError('setup options must be an object');
  }

  const unsupported = Object.keys(options).filter((key) => key !== 'argv');

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported setup option(s): ${unsupported.join(', ')}`,
    );
  }

  const { argv } = options as SetupOptions;

  if (argv !== undefined) {
    if (
      !Array.isArray(argv) ||
      [...argv].some((arg) => typeof arg !== 'string')
    ) {
      throw cheetorError('setup argv must be an array of strings');
    }

    if (argv.length < 2) {
      throw cheetorError(
        'setup argv must contain at least two entries (node and script)',
      );
    }
  }
}

function isSameArgv(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const proto = Object.getPrototypeOf(value) as unknown;

  return proto === Object.prototype || proto === null;
}

function toInlineCommandBuilder(
  module: ModuleInput,
  reservedFlags: ReadonlySet<string>,
): CommandBuilder {
  const node = toCommandBuilder(module, reservedFlags);

  if (!node) {
    throw cheetorError('command module must define a string "command"');
  }

  return node;
}

function hasCustomHelpOption(cmd: Command): boolean {
  // Commander has no public getter; this compatibility check is covered by help tests.
  return (cmd as Command & { _helpOption?: unknown })._helpOption !== undefined;
}

function contextualError(
  error: unknown,
  context: string,
  ErrorType: ErrorConstructor = TypeError,
): Error {
  const message = error instanceof Error ? error.message : String(error);

  return cheetorError(
    `${context}: ${message.replace(/^cheetor: /, '')}`,
    ErrorType,
    error,
  );
}

function toLoadedCommandBuilder(
  module: ModuleInput,
  path: string,
  reservedFlags: ReadonlySet<string>,
): CommandBuilder | undefined {
  try {
    return toCommandBuilder(module, reservedFlags, true);
  } catch (error) {
    throw contextualError(error, `command module "${path}" is invalid`);
  }
}

export class Cheetor {
  private cli: Cli;

  private pending: Array<
    () => CommandBuilder | Promise<CommandBuilder | undefined> | undefined
  > = [];

  private sink: CommandSink = {};

  private parsed?: Promise<Parsed>;

  private parsedArgv?: readonly string[];

  private started = false;

  private building = false;

  private readonly reservedFlags: ReadonlySet<string>;

  private readonly homepageValue: string | undefined;

  private readonly repositoryValue: string;

  private readonly rootValue: string | URL;

  private readonly versionValue: string | undefined;

  private siteValue: string | undefined;

  constructor(pkg: Pkg, root: string | URL = import.meta.url) {
    if (!isPlainObject(pkg)) {
      throw cheetorError(
        'Cheetor constructor expects a parsed package.json object, not a path',
      );
    }

    const { bin, homepage, name = 'cheetor', version } = pkg;
    const { repository } = pkg;

    assertOptionalString(name, 'package name');
    assertOptionalString(version, 'package version');
    assertOptionalString(homepage, 'package homepage');
    assertBin(bin);

    if (name !== undefined && !name.trim()) {
      throw cheetorError('package name must not be empty');
    }

    let repositoryUrl = '';

    if (typeof repository === 'string') {
      repositoryUrl = repository;
    } else if (repository !== undefined) {
      if (
        repository === null ||
        typeof repository !== 'object' ||
        Array.isArray(repository)
      ) {
        throw cheetorError('package repository must be a string or an object');
      }

      assertOptionalString(repository.url, 'package repository url');
      repositoryUrl = repository.url ?? '';
    }

    this.rootValue = root;

    const reservedFlags = new Set(['-h', '--help']);

    if (version) {
      reservedFlags.add('-v');
      reservedFlags.add('--version');
    }

    this.reservedFlags = reservedFlags;
    this.homepageValue = homepage;
    this.versionValue = version;
    this.repositoryValue = normalizeRepository(repositoryUrl);

    const cli = new Command(parseBin(bin, name) || name);

    if (version) {
      cli.version(version, '-v, --version', 'Display version number');
    }

    this.cli = cli;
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
      if (!hasCustomHelpOption(cmd)) {
        cmd.helpOption('-h, --help', 'Display this message');
      }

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

  private async prepare(
    cli: Cli,
    hasSetupAction: boolean,
    argv: readonly string[],
  ): Promise<Parsed> {
    const nodes = await Promise.all(this.pending.map((load) => load()));
    const seenTokens = new Map<string, { token: string }>();
    const seenAliases = new Map<string, { token: string }>();

    for (const existing of cli.commands) {
      const token = existing.name();

      seenTokens.set(token, { token });

      for (const alias of existing.aliases()) {
        seenAliases.set(alias, { token });
      }
    }

    const loaded = nodes.filter(
      (node): node is CommandBuilder => node !== undefined,
    );

    for (const node of loaded) {
      if (seenTokens.has(node.token)) {
        throw cheetorError(`duplicate command "${node.token}"`);
      }

      const aliasOwner = seenAliases.get(node.token);

      if (aliasOwner) {
        throw cheetorError(
          `command "${node.token}" conflicts with an alias of "${aliasOwner.token}"`,
        );
      }

      for (const alias of node.aliasList()) {
        if (seenTokens.has(alias)) {
          throw cheetorError(
            `command alias "${alias}" conflicts with command "${alias}"`,
          );
        }

        if (seenAliases.has(alias)) {
          throw cheetorError(`duplicate command alias "${alias}"`);
        }

        seenAliases.set(alias, node);
      }

      seenTokens.set(node.token, node);
    }

    this.building = true;

    for (const node of loaded) {
      node.build(cli, this.sink);
    }

    this.sink.hasSetupAction = hasSetupAction;
    this.decorateHelp(cli);
    cli.hook('preAction', (_command, actionCommand) => {
      this.sink.command = actionCommand;
    });

    // `parseAsync` awaits action handlers that return a promise, so async
    // commands complete before the returned promise (and the process) ends.
    await cli.parseAsync(argv);

    return toParsed(cli, this.sink.command);
  }

  private ensureConfigurable(): void {
    if (this.started) {
      throw cheetorError(
        'setup() has already been called; register commands and call config() before setup()',
      );
    }
  }

  private assertLoaderRoot(path: string): void {
    if (path.startsWith('.')) {
      assertDirectoryRoot(this.root);
    }
  }

  get homepage(): string | undefined {
    return this.homepageValue;
  }

  get repository(): string {
    return this.repositoryValue;
  }

  get root(): string | URL {
    return this.rootValue;
  }

  get site(): string | undefined {
    return this.siteValue;
  }

  get version(): string | undefined {
    return this.versionValue;
  }

  config(func: (cli: Cli) => Cli): this {
    this.ensureConfigurable();
    assertFunction(func, 'config callback');

    const configured = func(this.cli);

    if (!(configured instanceof Command)) {
      throw cheetorError('config callback must return the Commander instance');
    }

    if (configured !== this.cli) {
      throw cheetorError(
        'config callback must return the same Commander instance',
      );
    }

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

      const child = new CommandBuilder(target, description, this.reservedFlags);

      builder?.(child);

      this.pending.push(() => child);

      return this;
    }

    if (
      target === null ||
      typeof target !== 'object' ||
      Array.isArray(target)
    ) {
      throw cheetorError(
        'command() expects a command name string or a module object',
      );
    }

    const node = toInlineCommandBuilder(target as Module, this.reservedFlags);

    this.pending.push(() => node);

    return this;
  }

  commandFrom(path: string): this {
    this.ensureConfigurable();
    assertString(path, 'command path');

    if (!path.trim()) {
      throw cheetorError('command path must not be empty');
    }

    this.assertLoaderRoot(path);

    this.pending.push(async () => {
      let module: Module;

      try {
        module = await importFrom<Module>(path, String(this.root));
      } catch (error) {
        throw contextualError(
          error,
          `command module "${path}" failed to load`,
          Error,
        );
      }

      const node = toLoadedCommandBuilder(module, path, this.reservedFlags);

      if (!node) {
        throw cheetorError(
          `command module "${path}" does not export a command`,
        );
      }

      return node;
    });

    return this;
  }

  commandSafe(path: string): this {
    this.ensureConfigurable();
    assertString(path, 'command path');

    if (!path.trim()) {
      throw cheetorError('command path must not be empty');
    }

    this.assertLoaderRoot(path);

    this.pending.push(async () => {
      let module: Module | false;

      try {
        module = await importFromSafe<Module>(path, String(this.root));
      } catch (error) {
        throw contextualError(
          error,
          `command module "${path}" failed to load`,
          Error,
        );
      }

      return module
        ? toLoadedCommandBuilder(module, path, this.reservedFlags)
        : undefined;
    });

    return this;
  }

  commandSmart(
    func: () => Module | undefined | Promise<Module | undefined>,
  ): this {
    this.ensureConfigurable();
    assertFunction(func, 'command factory');

    this.pending.push(async () => {
      let module: Module | undefined;

      try {
        module = await func();
      } catch (error) {
        throw contextualError(error, 'commandSmart() factory failed', Error);
      }

      if (module === undefined) {
        return undefined;
      }

      try {
        return toInlineCommandBuilder(module, this.reservedFlags);
      } catch (error) {
        throw contextualError(error, 'commandSmart() module is invalid');
      }
    });

    return this;
  }

  website(site: string): this {
    this.ensureConfigurable();
    assertString(site, 'website');
    this.siteValue = site;

    return this;
  }

  setup(options?: SetupOptions): Promise<Parsed>;
  setup<T>(
    action: (parsed: Parsed) => T,
    options?: SetupOptions,
  ): Promise<Awaited<T>>;
  setup<T>(
    actionOrOptions?: ((parsed: Parsed) => T) | SetupOptions,
    options?: SetupOptions,
  ): Promise<Awaited<T> | Parsed> {
    let action: ((parsed: Parsed) => T) | undefined;
    let setupOptions: SetupOptions | undefined;

    if (typeof actionOrOptions === 'function') {
      action = actionOrOptions;
      setupOptions = options;
    } else if (
      actionOrOptions !== null &&
      typeof actionOrOptions === 'object' &&
      !Array.isArray(actionOrOptions)
    ) {
      if (options !== undefined) {
        throw cheetorError('setup options must be provided once');
      }

      setupOptions = actionOrOptions as SetupOptions;
    } else {
      assertOptionalFunction(actionOrOptions, 'setup action');
      setupOptions = options;
    }

    assertSetupOptions(setupOptions);

    const nextArgv = setupOptions?.argv;

    if (
      nextArgv !== undefined &&
      this.parsedArgv !== undefined &&
      !isSameArgv(nextArgv, this.parsedArgv)
    ) {
      throw cheetorError(
        'setup() has already been called; argv cannot be changed after the first setup() call',
      );
    }

    this.started = true;

    let { parsed } = this;

    if (!parsed) {
      const argv = [...(nextArgv ?? process.argv)];
      this.parsedArgv = argv;
      parsed = this.prepare(this.cli, typeof action === 'function', argv);
      this.parsed = parsed;
      parsed.catch(() => {
        if (this.building) {
          return;
        }

        this.started = false;
        this.parsedArgv = undefined;
        this.parsed = undefined;
      });
    }

    return parsed.then((value): Awaited<T> | Parsed =>
      typeof action === 'function' ? (action(value) as Awaited<T>) : value,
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
