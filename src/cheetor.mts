import { Command } from 'commander';

import {
  CommandBuilder,
  type Module,
  type ModuleInput,
  type SubcommandBuilder,
  toCommandBuilder,
} from './command-builder.mts';
import {
  assertFunction,
  assertObject,
  assertOptionalFunction,
  assertOptionalString,
  assertString,
  cheetorError,
  isRecord,
} from './errors.mts';
import { assertDirectoryRoot, importFrom, importFromSafe } from './lib.mts';
import {
  type Bin,
  assertBin,
  isSameLocation,
  normalizeRepository,
  parseBin,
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

function parseSetupOptions(options: unknown): readonly string[] | undefined {
  if (options === undefined) {
    return undefined;
  }

  assertObject(options, 'setup options must be an object');

  const unsupported = Object.keys(options).filter((key) => key !== 'argv');

  if (unsupported.length > 0) {
    throw cheetorError(
      `unsupported setup option(s): ${unsupported.join(', ')}`,
    );
  }

  const { argv } = options;

  if (argv === undefined) {
    return undefined;
  }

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

  return argv;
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
  if (!isRecord(value)) {
    return false;
  }

  const proto = Object.getPrototypeOf(value) as unknown;

  return proto === Object.prototype || proto === null;
}

type SetupAction<T> = (parsed: Parsed) => T;

type SetupArgs<T> = {
  action?: SetupAction<T>;
  argv?: readonly string[];
};

function resolveSetupArgs<T>(
  actionOrOptions: SetupAction<T> | SetupOptions | undefined,
  options: SetupOptions | undefined,
): SetupArgs<T> {
  if (typeof actionOrOptions === 'function') {
    return {
      action: actionOrOptions,
      argv: parseSetupOptions(options),
    };
  }

  if (isRecord(actionOrOptions)) {
    if (options !== undefined) {
      throw cheetorError('setup options must be provided once');
    }

    return { argv: parseSetupOptions(actionOrOptions) };
  }

  assertOptionalFunction(actionOrOptions, 'setup action');

  return { argv: parseSetupOptions(options) };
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

function toInlineCommandBuilder(
  module: ModuleInput,
  reservedFlags: ReadonlySet<string>,
  context?: string,
): CommandBuilder {
  try {
    const node = toCommandBuilder(module, reservedFlags);

    if (!node) {
      throw cheetorError('command module must define a string "command"');
    }

    return node;
  } catch (error) {
    if (context) {
      throw contextualError(error, context);
    }

    throw error;
  }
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

function repositoryUrlFrom(repository: Pkg['repository']): string {
  if (repository === undefined) {
    return '';
  }

  if (typeof repository === 'string') {
    return repository;
  }

  assertObject(repository, 'package repository must be a string or an object');
  assertOptionalString(repository.url, 'package repository url');

  return repository.url ?? '';
}

function assertUniqueCommands(
  cli: Cli,
  nodes: readonly CommandBuilder[],
): void {
  const tokens = new Set<string>();
  const aliases = new Map<string, string>();

  for (const existing of cli.commands) {
    const token = existing.name();

    tokens.add(token);

    for (const alias of existing.aliases()) {
      aliases.set(alias, token);
    }
  }

  for (const node of nodes) {
    if (tokens.has(node.token)) {
      throw cheetorError(`duplicate command "${node.token}"`);
    }

    const aliasOwner = aliases.get(node.token);

    if (aliasOwner) {
      throw cheetorError(
        `command "${node.token}" conflicts with an alias of "${aliasOwner}"`,
      );
    }

    for (const alias of node.aliasList()) {
      if (tokens.has(alias)) {
        throw cheetorError(
          `command alias "${alias}" conflicts with command "${alias}"`,
        );
      }

      if (aliases.has(alias)) {
        throw cheetorError(`duplicate command alias "${alias}"`);
      }

      aliases.set(alias, node.token);
    }

    tokens.add(node.token);
  }
}

export class Cheetor {
  private cli: Cli;

  private pending: Array<
    () => CommandBuilder | Promise<CommandBuilder | undefined> | undefined
  > = [];

  private parsed?: { argv: readonly string[]; result: Promise<Parsed> };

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

    assertString(name, 'package name');
    assertOptionalString(version, 'package version');
    assertOptionalString(homepage, 'package homepage');
    assertBin(bin);

    if (!name.trim()) {
      throw cheetorError('package name must not be empty');
    }

    const repositoryUrl = repositoryUrlFrom(pkg.repository);

    this.rootValue = root;

    this.reservedFlags = new Set(
      version ? ['-h', '--help', '-v', '--version'] : ['-h', '--help'],
    );
    this.homepageValue = homepage;
    this.versionValue = version;
    this.repositoryValue = normalizeRepository(repositoryUrl);

    const cli = new Command(parseBin(bin, name) || name);

    cli.helpOption('-h, --help', 'Display this message');

    if (version) {
      cli.version(version, '-v, --version', 'Display version number');
    }

    this.cli = cli;
  }

  private decorateHelp(): void {
    const { cli, homepage, repository, site = homepage, version } = this;
    const hasWebsite = Boolean(site && !isSameLocation(site, repository));

    const footer = [
      hasWebsite ? `Website: ${site}` : '',
      repository ? `Repository: ${repository}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const footerText = footer ? `\n${footer}` : '';

    const visit = (cmd: Command): void => {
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
    hasSetupAction: boolean,
    argv: readonly string[],
  ): Promise<Parsed> {
    const { cli } = this;
    const nodes = await Promise.all(this.pending.map((load) => load()));
    const loaded = nodes.filter(
      (node): node is CommandBuilder => node !== undefined,
    );

    assertUniqueCommands(cli, loaded);

    this.building = true;

    for (const node of loaded) {
      node.build(cli, hasSetupAction);
    }

    this.decorateHelp();

    let executed: Command | undefined;

    cli.hook('preAction', (_command, actionCommand) => {
      executed = actionCommand;
    });

    // `parseAsync` awaits action handlers that return a promise, so async
    // commands complete before the returned promise (and the process) ends.
    await cli.parseAsync(argv);

    return toParsed(cli, executed);
  }

  private ensureConfigurable(): void {
    if (this.parsed) {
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

  private queueLoadedCommand(path: string, isOptional: boolean): this {
    this.ensureConfigurable();
    assertString(path, 'command path');

    if (!path.trim()) {
      throw cheetorError('command path must not be empty');
    }

    this.assertLoaderRoot(path);

    const root = String(this.root);

    this.pending.push(async () => {
      let module: Module | false;

      try {
        module = isOptional
          ? await importFromSafe<Module>(path, root)
          : await importFrom<Module>(path, root);
      } catch (error) {
        throw contextualError(
          error,
          `command module "${path}" failed to load`,
          Error,
        );
      }

      const node = module
        ? toLoadedCommandBuilder(module, path, this.reservedFlags)
        : undefined;

      if (!node && !isOptional) {
        throw cheetorError(
          `command module "${path}" does not export a command`,
        );
      }

      return node;
    });

    return this;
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

    if (configured !== this.cli) {
      throw cheetorError(
        configured instanceof Command
          ? 'config callback must return the same Commander instance'
          : 'config callback must return the Commander instance',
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
      const child = new CommandBuilder(target, description, this.reservedFlags);

      assertOptionalFunction(builder, 'command builder');
      builder?.(child);

      this.pending.push(() => child);

      return this;
    }

    if (!isRecord(target)) {
      throw cheetorError(
        'command() expects a command name string or a module object',
      );
    }

    if (description !== undefined || builder !== undefined) {
      throw cheetorError(
        'module form of command() does not accept description or builder arguments',
      );
    }

    const node = toInlineCommandBuilder(target as Module, this.reservedFlags);

    this.pending.push(() => node);

    return this;
  }

  commandFrom(path: string): this {
    return this.queueLoadedCommand(path, false);
  }

  commandSafe(path: string): this {
    return this.queueLoadedCommand(path, true);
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

      return toInlineCommandBuilder(
        module,
        this.reservedFlags,
        'commandSmart() module is invalid',
      );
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
    const { action, argv: nextArgv } = resolveSetupArgs<T>(
      actionOrOptions,
      options,
    );

    if (
      nextArgv !== undefined &&
      this.parsed !== undefined &&
      !isSameArgv(nextArgv, this.parsed.argv)
    ) {
      throw cheetorError(
        'setup() has already been called; argv cannot be changed after the first setup() call',
      );
    }

    let state = this.parsed;

    if (!state) {
      const argv = [...(nextArgv ?? process.argv)];
      const result = this.prepare(action !== undefined, argv);
      state = { argv, result };
      this.parsed = state;
      result.catch(() => {
        if (this.building) {
          return;
        }

        this.parsed = undefined;
      });
    }

    return state.result.then((value): Awaited<T> | Parsed =>
      action ? (action(value) as Awaited<T>) : value,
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
