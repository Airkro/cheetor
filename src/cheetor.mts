import { Command } from 'commander';

import {
  CommandBuilder,
  type CommandSink,
  type Module,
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
import { importFrom, importFromSafe } from './lib.mts';
import {
  type Bin,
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

export class Cheetor {
  private cli: Promise<Cli>;

  private pending: Array<
    () => CommandBuilder | Promise<CommandBuilder | undefined> | undefined
  > = [];

  private sink: CommandSink = {};

  private parsed?: Promise<Parsed>;

  private started = false;

  private readonly homepageValue: string | undefined;

  private readonly repositoryValue: string;

  private readonly rootValue: string | URL;

  private readonly versionValue: string | undefined;

  private siteValue: string | undefined;

  constructor(pkg: Pkg, root: string | URL = import.meta.url) {
    if (typeof pkg !== 'object' || pkg === null) {
      throw cheetorError(
        'Cheetor constructor expects a parsed package.json object, not a path',
      );
    }

    this.rootValue = root;

    const { bin, homepage, name = 'cheetor', version } = pkg;
    const { repository } = pkg;
    const repositoryUrl =
      typeof repository === 'string' ? repository : (repository?.url ?? '');

    this.homepageValue = homepage;
    this.versionValue = version;
    this.repositoryValue = normalizeRepository(repositoryUrl);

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
    this.siteValue = site;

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
