import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { importFrom, importFromSafe } from '../src/lib.mts';
import type {
  Cli,
  Module,
  OptionConfig,
  OptionSpec,
  Parsed,
  Pkg,
  SubcommandBuilder,
} from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

import { Run } from './helper/util.mts';

const pkgData = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

interface FakeOption {
  flags: string;
  description: string;
  defaultValue?: unknown;
  default(value: unknown): FakeOption;
}

interface FakeHelpText {
  position: string;
  text: string;
}

interface FakeCommand {
  _name: string;
  descriptionText: string;
  versionValue: string | undefined;
  helpOptionSet: { flags: string; description: string } | undefined;
  helpTexts: FakeHelpText[];
  commands: FakeCommand[];
  options: FakeOption[];
  _aliasList: string[];
  actionCalls: unknown[];
  outputHelpCalls: number;
  parsedArgv: string[] | undefined;
  args: string[];
  name(value?: string): string | FakeCommand;
  description(text: string): FakeCommand;
  version(v: string, flags?: string, description?: string): FakeCommand;
  helpOption(flags: string, description?: string): FakeCommand;
  addHelpText(position: string, text: string): FakeCommand;
  command(nameAndArgs: string): FakeCommand;
  createOption(flags: string, description?: string): FakeOption;
  addOption(opt: FakeOption): FakeCommand;
  option(
    flags: string,
    description?: string,
    defaultValue?: unknown,
  ): FakeCommand;
  action(fn: unknown): FakeCommand;
  outputHelp(): void;
  alias(a: string): FakeCommand;
  optsWithGlobals(): Record<string, unknown>;
  parseAsync(argv: string[]): Promise<FakeCommand>;
}

function makeOption(flags: string, description = ''): FakeOption {
  const option: FakeOption = {
    flags,
    description,
    default(value: unknown) {
      option.defaultValue = value;
      return option;
    },
  };
  return option;
}

const h = vi.hoisted(() => {
  const created: FakeCommand[] = [];

  function make(name?: string): FakeCommand {
    const cmd: FakeCommand = {
      _name: name ?? '',
      descriptionText: '',
      versionValue: undefined,
      helpOptionSet: undefined,
      helpTexts: [],
      commands: [],
      options: [],
      _aliasList: [],
      actionCalls: [],
      outputHelpCalls: 0,
      parsedArgv: undefined,
      args: [],
      name(value?: string) {
        if (value === undefined) {
          return cmd._name;
        }
        cmd._name = value;
        return cmd;
      },
      description(text: string) {
        cmd.descriptionText = text;
        return cmd;
      },
      version(v: string) {
        cmd.versionValue = v;
        return cmd;
      },
      helpOption(flags: string, description = '') {
        cmd.helpOptionSet = { flags, description };
        return cmd;
      },
      addHelpText(position: string, text: string) {
        cmd.helpTexts.push({ position, text });
        return cmd;
      },
      command(nameAndArgs: string) {
        const child = make(nameAndArgs.split(/\s+/, 1)[0] ?? '');
        cmd.commands.push(child);
        return child;
      },
      createOption(flags: string, description?: string) {
        return makeOption(flags, description);
      },
      addOption(option: FakeOption) {
        cmd.options.push(option);
        return cmd;
      },
      option(flags: string, description?: string, defaultValue?: unknown) {
        const option = makeOption(flags, description);
        if (defaultValue !== undefined) {
          option.defaultValue = defaultValue;
        }
        cmd.options.push(option);
        return cmd;
      },
      action(fn: unknown) {
        cmd.actionCalls.push(fn);
        return cmd;
      },
      outputHelp() {
        cmd.outputHelpCalls += 1;
      },
      alias(a: string) {
        cmd._aliasList.push(a);
        return cmd;
      },
      optsWithGlobals() {
        return {};
      },
      parseAsync(argv: string[]) {
        cmd.parsedArgv = argv;
        return Promise.resolve(cmd);
      },
    };

    created.push(cmd);
    return cmd;
  }

  return { created, make };
});

vi.mock('commander', () => ({
  // `make` is a plain function declaration, so `new Command(name)` constructs
  // the fake (a function returning an object yields that object).
  Command: h.make,
  program: h.make(),
}));

const FIXTURE = new URL('./fixture/', import.meta.url).href;

const configureCli = (cli: Cli): Cli => cli;

function makeCheetor(
  pkg: ConstructorParameters<typeof Cheetor>[0],
  root: ConstructorParameters<typeof Cheetor>[1] = import.meta.url,
) {
  const c = new Cheetor(pkg, root);
  const cli = h.created.at(-1);
  if (!cli) {
    throw new Error('no fake cli was created');
  }
  return { c, cli };
}

function findChild(
  cmd: FakeCommand | undefined,
  name: string,
): FakeCommand | undefined {
  return cmd?.commands.find((entry) => entry._name === name);
}

function command(child: FakeCommand | undefined): FakeCommand {
  if (!child) {
    throw new Error('expected a command to be registered');
  }
  return child;
}

function optionFlags(cmd: FakeCommand): string[] {
  return cmd.options.map((option) => option.flags);
}

describe('lib', () => {
  it('importFrom with relative path', async () => {
    const mod = await importFrom<{ command: string; describe: string }>(
      './command.mjs',
      FIXTURE,
    );
    expect(mod.command).toBe('test');
  });

  it('importFrom with bare path', async () => {
    const mod = await importFrom<typeof import('node:path')>('node:path');
    expect(typeof mod.join).toBe('function');
  });

  it('importFromSafe success', async () => {
    const mod = await importFromSafe<Module>('./command.mjs', FIXTURE);
    expect(mod).toMatchObject({
      command: 'test',
      describe: 'command test',
    });
  });

  it('importFromSafe returns false on missing module', async () => {
    const result = await importFromSafe('./__missing__.mjs', FIXTURE);
    expect(result).toBe(false);
  });

  it('importFromSafe rethrows non-module errors', async () => {
    await expect(importFromSafe('./throws.mjs', FIXTURE)).rejects.toThrow(
      'boom',
    );
  });
});

describe('Cheetor constructor', () => {
  it('extracts metadata from pkg object', () => {
    const { c } = makeCheetor(pkgData);
    expect(c.homepage).toBe('https://www.npmjs.com/package/cheetor');
    expect(c.repository).toBe('https://github.com/Airkro/cheetor');
  });

  it('ignores non-github repository and defaults name', () => {
    const { c, cli } = makeCheetor({
      homepage: 'https://example.com',
      repository: { url: 'https://example.com/x.git' },
    });
    expect(c.repository).toBe('');
    expect(c.homepage).toBe('https://example.com');
    expect(cli.name()).toBe('cheetor');
  });

  it('accepts a string-form github repository', () => {
    const { c } = makeCheetor({
      repository: 'git+https://github.com/a/b.git',
    });
    expect(c.repository).toBe('https://github.com/a/b');
  });

  it('normalizes github repository URL variants', () => {
    const cases: [string, string][] = [
      ['https://github.com/a/b/', 'https://github.com/a/b'],
      ['git@github.com:a/b.git', 'https://github.com/a/b'],
      ['ssh://git@github.com/a/b.git', 'https://github.com/a/b'],
      ['git://github.com/a/b.git', 'https://github.com/a/b'],
      ['git+ssh://git@github.com/a/b.git', 'https://github.com/a/b'],
      ['github:a/b', 'https://github.com/a/b'],
      ['github:a/b.git', 'https://github.com/a/b'],
      ['github:a/b/', 'https://github.com/a/b'],
      ['git@github.com:a', ''],
      ['https://gitlab.com/a/b', ''],
    ];

    for (const [repository, expected] of cases) {
      const { c } = makeCheetor({ repository });
      expect(c.repository).toBe(expected);
    }
  });

  it('uses pkg name when bin is a string', () => {
    const { cli } = makeCheetor({ name: 'mypkg', bin: 'bin.js' });
    expect(cli.name()).toBe('mypkg');
  });

  it('uses single bin key when bin is a single-key object', () => {
    const { cli } = makeCheetor({ name: 'mypkg', bin: { one: 'x' } });
    expect(cli.name()).toBe('one');
  });

  it('uses pkg name when bin object has many keys', () => {
    const { cli } = makeCheetor({
      name: 'mypkg',
      bin: { one: 'x', two: 'y' },
    });
    expect(cli.name()).toBe('mypkg');
  });

  it('sets version when provided', () => {
    const { cli } = makeCheetor({ name: 'mypkg', version: '1.2.3' });
    expect(cli.versionValue).toBe('1.2.3');
  });

  it('does not set version when not provided', () => {
    const { cli } = makeCheetor({ name: 'mypkg' });
    expect(cli.versionValue).toBeUndefined();
  });

  it('rejects a package.json path string', () => {
    expect(() => new Cheetor('../package.json' as never)).toThrow(
      'parsed package.json object',
    );
  });
});

describe('Cheetor methods', () => {
  it('config calls the function with the cli', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    const originalArgv = process.argv;
    process.argv = ['node', 'cheetor', 'serve', '--fast'];
    let receivedName = '';
    c.config((entry) => {
      receivedName = entry.name() as string;
      return entry;
    });
    try {
      await c.setup();
    } finally {
      process.argv = originalArgv;
    }
    expect(receivedName).toBe('test');
    expect(cli.parsedArgv).toEqual(['node', 'cheetor', 'serve', '--fast']);
  });

  it('command registers with string name and description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('static', 'description');
    await c.setup();
    const staticCommand = command(findChild(cli, 'static'));
    expect(staticCommand._name).toBe('static');
    expect(staticCommand.descriptionText).toBe('description');
  });

  it('command registers nested subcommands', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('deploy', 'Deploy things', (deploy) => {
      deploy.option('-e, --env <env>', 'Target environment');
      deploy.command('rollout <name>', 'Rollout a service');
    });
    await c.setup();
    const deploy = command(findChild(cli, 'deploy'));
    const rollout = command(findChild(deploy, 'rollout'));
    expect(deploy.descriptionText).toBe('Deploy things');
    expect(rollout._name).toBe('rollout');
  });

  it('command registers with module object', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command({ command: 'test', describe: 'command test' });
    await c.setup();
    const testCommand = command(findChild(cli, 'test'));
    expect(testCommand._name).toBe('test');
    expect(testCommand.descriptionText).toBe('command test');
  });

  it('command registers module options and action', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    const action = vi.fn();
    c.command({
      command: 'build',
      describe: 'command build',
      options: [
        ['-f, --force', 'Force mode'],
        ['--level <level>', 'Level', { default: 'basic' }],
      ],
      action,
    });
    await c.setup();
    const build = command(findChild(cli, 'build'));
    expect(optionFlags(build)).toEqual(['-f, --force', '--level <level>']);
    expect(build.options[1]?.defaultValue).toBe('basic');
    expect(typeof build.actionCalls[0]).toBe('function');
  });

  it('command handles missing description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('onlyname');
    await c.setup();
    expect(command(findChild(cli, 'onlyname')).descriptionText).toBe('');
  });

  it('command handles module without description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command({ command: 'nondesc' });
    await c.setup();
    expect(command(findChild(cli, 'nondesc')).descriptionText).toBe('');
  });

  it('command ignores module without command field', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command({ describe: 'no command here' });
    await c.setup();
    expect(cli.commands.length).toBe(0);
  });

  it('rejects duplicate top-level command names', async () => {
    const { c } = makeCheetor({ name: 'test' });
    c.command('dup', 'First');
    c.command('dup', 'Second');
    await expect(c.setup()).rejects.toThrow('duplicate command "dup"');
  });

  it('rejects duplicate nested command names', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.command('parent', 'Parent', (parent) => {
        parent.command('child', 'Child');
        parent.command('child', 'Child again');
      }),
    ).toThrow('duplicate command "child"');
  });

  it('command rejects invalid targets', () => {
    for (const invalid of [null, 123, false, undefined]) {
      const { c } = makeCheetor({ name: 'test' });
      expect(() => c.command(invalid as never)).toThrow(
        'command() expects a command name string or a module object',
      );
    }
  });

  it('command validates string form arguments', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() => c.command('serve', 123 as never)).toThrow(
      'command description must be a string',
    );
    expect(() => c.command('serve', 'Serve', 123 as never)).toThrow(
      'command builder must be a function',
    );
  });

  it('command rejects yargs-style module fields', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.command({
        command: 'legacy',
        builder: () => {},
        handler: () => {},
      } as never),
    ).toThrow(
      'yargs-style module fields "builder"/"handler" are not supported',
    );
  });

  it('command rejects a non-string module command', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() => c.command({ command: ['a', 'b'] } as never)).toThrow(
      'module "command" must be a string',
    );
  });

  it('command rejects unsupported option config keys', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.command({
        command: 'build',
        options: [['-f, --force', 'Force', { alias: 'f' }]],
      } as never),
    ).toThrow('unsupported option config key(s): alias');
  });

  it('command rejects invalid module fields', () => {
    const cases: Array<[unknown, string]> = [
      [{ command: 'x', describe: 123 }, 'command description must be a string'],
      [{ command: 'x', options: 'bad' }, 'module "options" must be an array'],
      [
        { command: 'x', options: ['bad'] },
        'module option must be a [name, description, config?] tuple',
      ],
      [
        { command: 'x', options: [['only']] },
        'module option must be a [name, description, config?] tuple',
      ],
      [
        { command: 'x', options: [['a', 'b', {}, 'extra']] },
        'module option must be a [name, description, config?] tuple',
      ],
      [{ command: 'x', action: 'nope' }, 'command action must be a function'],
      [
        { command: 'x', options: [[123, 'desc']] },
        'option name must be a string',
      ],
      [
        { command: 'x', options: [['verbose', 'Verbose']] },
        'option name must be a flag starting with "-"',
      ],
      [
        { command: 'x', handler: () => {} },
        'yargs-style module fields "builder"/"handler" are not supported',
      ],
    ];
    for (const [moduleValue, message] of cases) {
      const { c } = makeCheetor({ name: 'test' });
      expect(() => c.command(moduleValue as never)).toThrow(message);
    }
  });

  it('command accepts a function module', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    const moduleValue = Object.assign(() => {}, {
      command: 'fn',
      describe: 'Function module',
    });
    c.command(moduleValue as never);
    await c.setup();
    expect(command(findChild(cli, 'fn')).descriptionText).toBe(
      'Function module',
    );
  });

  it('command rejects invalid builder calls', () => {
    const cases: Array<[(node: SubcommandBuilder) => unknown, string]> = [
      [(node) => node.command(123 as never), 'command name must be a string'],
      [
        (node) => node.command('x', 123 as never),
        'command description must be a string',
      ],
      [
        (node) => node.command('x', 'd', 123 as never),
        'command builder must be a function',
      ],
      [
        (node) => node.option(123 as never, 'd'),
        'option name must be a string',
      ],
      [
        (node) => node.option('verbose', 'Verbose'),
        'option name must be a flag starting with "-"',
      ],
      [
        (node) => node.option('-', 'Dash'),
        'option name must be a flag starting with "-"',
      ],
      [
        (node) => node.option('--x', 123 as never),
        'option description must be a string',
      ],
      [
        (node) => node.option('--x', 'd', null as never),
        'option config must be an object',
      ],
      [
        (node) => node.option('--x', 'd', 'bad' as never),
        'option config must be an object',
      ],
      [
        (node) => node.action('nope' as never),
        'command action must be a function',
      ],
      [(node) => node.alias(123 as never), 'command alias must be a string'],
      [
        (node) => node.description(123 as never),
        'command description must be a string',
      ],
    ];
    for (const [invoke, message] of cases) {
      const { c } = makeCheetor({ name: 'test' });
      expect(() =>
        c.command('wrap', 'w', (node) => {
          invoke(node);
        }),
      ).toThrow(message);
    }
  });

  it('command option accepts a config without a default', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('run', 'Run', (node) => {
      node.option('--mode <mode>', 'Mode', {});
    });
    await c.setup();
    const run = command(findChild(cli, 'run'));
    expect(optionFlags(run)).toEqual(['--mode <mode>']);
    expect(run.options[0]?.defaultValue).toBeUndefined();
  });

  it('rejects invalid method inputs', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() => c.commandSmart(123 as never)).toThrow(
      'command factory must be a function',
    );
    expect(() => c.commandFrom(123 as never)).toThrow(
      'command path must be a string',
    );
    expect(() => c.commandSafe(123 as never)).toThrow(
      'command path must be a string',
    );
    expect(() => c.website(123 as never)).toThrow('website must be a string');
    expect(() => c.config(123 as never)).toThrow(
      'config callback must be a function',
    );
  });

  it('commandSmart rejects an invalid module returned by the factory', async () => {
    for (const invalid of [null, 123]) {
      const { c } = makeCheetor({ name: 'test' });
      c.commandSmart(() => invalid as never);
      await expect(c.setup()).rejects.toThrow(
        'command() expects a command name string or a module object',
      );
    }
  });

  it('command rejects yargs-style extra arguments', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      (c.command as (...args: unknown[]) => unknown)(
        'serve',
        'Serve',
        () => {},
        () => {},
      ),
    ).toThrow('yargs-style command(name, description, builder, handler)');
  });

  it('middleware throws migration guidance', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() => c.middleware('a')).toThrow(Error);
    expect(() => c.middleware('a')).not.toThrow(TypeError);
    expect(() => c.middleware('a')).toThrow(
      /^cheetor: Cheetor\.middleware\(\) was removed; use config\(\(cli\) => cli\.hook\("preAction", \.\.\.\)\) instead$/,
    );
  });

  it('throws TypeError with a cheetor prefix for validation errors', () => {
    const { c } = makeCheetor({ name: 'test' });
    const runs = [
      () => c.website(123 as never),
      () => c.command('serve', 123 as never),
      () => c.command('serve', 'Serve', 123 as never),
      () =>
        c.command('bad', 'Bad', (node) => node.option('verbose', 'Verbose')),
      () => c.command({ command: ['a', 'b'] } as never),
      () =>
        c.command({
          command: 'x',
          options: [['-v', 'Verbose', { alias: 'x' }]],
        } as never),
      () => new Cheetor('../package.json' as never),
    ];

    for (const run of runs) {
      expect(run).toThrow(TypeError);
      expect(run).toThrow(/^cheetor: /);
    }
  });

  it('each command declares only its own options (Commander-native)', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('deploy', 'Deploy things', (deploy) => {
      deploy.option('-e, --env <env>', 'Target environment');
      deploy.command('rollout <name>', 'Rollout a service', (rollout) => {
        rollout.option('-f, --fast', 'Fast rollout');
      });
    });
    await c.setup();
    const deploy = command(findChild(cli, 'deploy'));
    const rollout = command(findChild(deploy, 'rollout'));
    // Each command lists only its own option; an ancestor's option reaches a
    // descendant through Commander's optsWithGlobals(), not copied onto it.
    expect(optionFlags(deploy)).toEqual(['-e, --env <env>']);
    expect(optionFlags(rollout)).toEqual(['-f, --fast']);
  });

  it('same-named option is declared independently at each level', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('a', 'Level A', (a) => {
      a.option('-s, --shared <value>', 'From A', { default: 'from-a' });
      a.command('b', 'Level B', (b) => {
        b.option('-s, --shared <value>', 'From B', { default: 'from-b' });
      });
    });
    await c.setup();
    const nodeA = command(findChild(cli, 'a'));
    const nodeB = command(findChild(nodeA, 'b'));
    const sharedA = nodeA.options.find((option) =>
      option.flags.includes('--shared'),
    );
    const sharedB = nodeB.options.find((option) =>
      option.flags.includes('--shared'),
    );
    // Each level keeps its own default (Commander merges at read time; a shared
    // flag with no explicit value resolves to the shallowest ancestor's default).
    expect(sharedA?.defaultValue).toBe('from-a');
    expect(sharedB?.description).toBe('From B');
    expect(sharedB?.defaultValue).toBe('from-b');
  });

  it('commandFrom imports a module and registers a command', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandFrom('./command.mjs');
    await c.setup();
    const test = command(findChild(cli, 'test'));
    expect(test._name).toBe('test');
    expect(test.descriptionText).toBe('command test');
    expect(optionFlags(test)).toEqual(['-f, --force', '--level <level>']);
    expect(typeof test.actionCalls[0]).toBe('function');
  });

  it('commandSafe registers module command when present', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandSafe('./command.mjs');
    await c.setup();
    expect(command(findChild(cli, 'test'))._name).toBe('test');
  });

  it('commandFrom handles module without description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandFrom('./deep/nondesc.mjs');
    await c.setup();
    expect(command(findChild(cli, 'nondesc')).descriptionText).toBe('');
  });

  it('commandSafe keeps cli when module has no command', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandSafe('./nocommand.mjs');
    await c.setup();
    expect(cli.commands.length).toBe(0);
  });

  it('commandSafe handles module without description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandSafe('./deep/nondesc.mjs');
    await c.setup();
    expect(command(findChild(cli, 'nondesc')).descriptionText).toBe('');
  });

  it('commandSafe keeps cli when module is missing', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandSafe('./__missing__.mjs');
    await c.setup();
    expect(cli.commands.length).toBe(0);
  });

  it('commandSafe rethrows real errors', async () => {
    const { c } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandSafe('./throws.mjs');
    await expect(c.setup()).rejects.toThrow('boom');
  });

  it('commandSmart registers command when module has one', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.commandSmart(() => ({ command: 'smart', describe: 'command smart' }));
    await c.setup();
    expect(command(findChild(cli, 'smart')).descriptionText).toBe(
      'command smart',
    );
  });

  it('commandSmart handles module without description', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.commandSmart(() => ({ command: 'nondesc' }));
    await c.setup();
    expect(command(findChild(cli, 'nondesc')).descriptionText).toBe('');
  });

  it('commandSmart registers module options and action', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    const action = vi.fn();
    c.commandSmart(() => ({
      command: 'smart',
      describe: 'command smart',
      options: [['-f, --force', 'Force mode']],
      action,
    }));
    await c.setup();
    const smart = command(findChild(cli, 'smart'));
    expect(optionFlags(smart)).toEqual(['-f, --force']);
    expect(typeof smart.actionCalls[0]).toBe('function');
  });

  it('commandSmart ignores module without command field', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.commandSmart(() => ({ describe: 'no command here' }));
    await c.setup();
    expect(cli.commands.length).toBe(0);
  });

  it('commandSmart keeps cli when func returns nothing', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.commandSmart(() => undefined);
    await c.setup();
    expect(cli.commands.length).toBe(0);
  });

  it('loads module commands in parallel while preserving registration order', async () => {
    const { c, cli } = makeCheetor({ name: 'test' }, FIXTURE);
    c.commandFrom('./parallel-a.mjs').commandFrom('./parallel-b.mjs');
    await c.setup();
    const a = (await import(
      new URL('./fixture/parallel-a.mjs', import.meta.url).href
    )) as { timing: { startedAt: number; finishedAt: number } };
    const b = (await import(
      new URL('./fixture/parallel-b.mjs', import.meta.url).href
    )) as { timing: { startedAt: number; finishedAt: number } };
    expect(b.timing.startedAt).toBeLessThan(a.timing.finishedAt);
    expect(cli.commands.map((entry) => entry._name)).toEqual(['alpha', 'beta']);
  });

  it('leaf command without action prints its help', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('ping', 'Ping the server');
    await c.setup();
    const ping = command(findChild(cli, 'ping'));
    const action = ping.actionCalls[0] as (...args: unknown[]) => void;
    action({}, ping);
    expect(ping.outputHelpCalls).toBe(1);
  });

  it('leaf command without action stays silent when setup action handles it', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('ping', 'Ping the server');
    await c.setup(() => 'handled');
    const ping = command(findChild(cli, 'ping'));
    const action = ping.actionCalls[0] as (...args: unknown[]) => void;
    action({}, ping);
    expect(ping.outputHelpCalls).toBe(0);
  });

  it('rejects registration and config changes after setup', async () => {
    const { c } = makeCheetor({ name: 'test' });
    await c.setup();
    const message = 'setup() has already been called';
    expect(() => c.config((cli) => cli)).toThrow(message);
    expect(() => c.command('late')).toThrow(message);
    expect(() => c.commandFrom('./command.mjs')).toThrow(message);
    expect(() => c.commandSafe('./command.mjs')).toThrow(message);
    expect(() => c.commandSmart(() => undefined)).toThrow(message);
    expect(() => c.website('https://site.com')).toThrow(message);
  });

  it('setup is idempotent across repeated calls', async () => {
    const { c, cli } = makeCheetor({
      name: 'test',
      version: '1.2.3',
      homepage: 'https://site.com',
    });
    c.command('sub', 'a sub');
    const first = await c.setup();
    const second = await c.setup();
    await c.setup(() => 'done');
    expect(second).toEqual(first);
    expect(cli.commands.map((entry) => entry._name)).toEqual(['sub']);
    expect(
      cli.helpTexts.filter((entry) => entry.position === 'beforeAll'),
    ).toHaveLength(1);
    expect(
      command(findChild(cli, 'sub')).helpTexts.filter(
        (entry) => entry.position === 'after',
      ),
    ).toHaveLength(1);
  });

  it('runs the setup action on every repeated setup call', async () => {
    const { c } = makeCheetor({ name: 'test' });
    const seen: string[] = [];
    await c.setup(() => {
      seen.push('first');
    });
    await c.setup(() => {
      seen.push('second');
    });
    expect(seen).toEqual(['first', 'second']);
  });

  it('website stores site', async () => {
    const { c } = makeCheetor({ name: 'test' });
    c.website('https://site.com');
    expect(c.site).toBe('https://site.com');
  });

  it('setup resolves a parsed snapshot', async () => {
    const { c } = makeCheetor({ name: 'test' });
    let received: unknown;
    await c.setup((parsed) => {
      received = parsed;
      return 'done';
    });
    expect(received).toEqual({ name: 'test', args: [], options: {} });
  });
});

describe('help rendering', () => {
  it('adds a version header to the program', async () => {
    const { c, cli } = makeCheetor({ name: 'test', version: '1.2.3' });
    await c.setup();
    expect(cli.helpTexts).toMatchSnapshot();
  });

  it('omits the version header when no version', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    await c.setup();
    expect(
      cli.helpTexts.some((entry) => entry.position === 'beforeAll'),
    ).toMatchSnapshot();
  });

  it('adds website and repository footer to program and commands', async () => {
    const { c, cli } = makeCheetor({
      name: 'test',
      homepage: 'https://site.com',
      repository: { url: 'git+https://github.com/a/b.git' },
    });
    c.command('sub', 'a sub');
    await c.setup();
    const sub = command(findChild(cli, 'sub'));
    expect(
      cli.helpTexts.filter((entry) => entry.position === 'after'),
    ).toMatchSnapshot();
    expect(
      sub.helpTexts.filter((entry) => entry.position === 'after'),
    ).toMatchSnapshot();
  });

  it('omits website when site equals repository', async () => {
    const { c, cli } = makeCheetor({
      name: 'test',
      repository: { url: 'git+https://github.com/a/b.git' },
    });
    c.website('https://github.com/a/b');
    await c.setup();
    expect(
      cli.helpTexts.filter((entry) => entry.position === 'after'),
    ).toMatchSnapshot();
  });

  it('omits website when site equals repository with trailing slash', async () => {
    const { c, cli } = makeCheetor({
      name: 'test',
      repository: { url: 'git+https://github.com/a/b.git' },
    });
    c.website('https://github.com/a/b/');
    await c.setup();
    expect(
      cli.helpTexts.filter((entry) => entry.position === 'after'),
    ).toMatchSnapshot();
  });

  it('keeps website when site cannot be parsed as a URL', async () => {
    const { c, cli } = makeCheetor({
      name: 'test',
      repository: { url: 'git+https://github.com/a/b.git' },
    });
    c.website('not a url');
    await c.setup();
    expect(
      cli.helpTexts.filter((entry) => entry.position === 'after'),
    ).toMatchSnapshot();
  });

  it('omits website when site is empty', async () => {
    const { c, cli } = makeCheetor({ name: 'test', homepage: '' });
    c.website('');
    await c.setup();
    expect(cli.helpTexts.length).toMatchSnapshot();
  });

  it('applies the help option label to every command', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('sub', 'a sub');
    await c.setup();
    const sub = command(findChild(cli, 'sub'));
    expect(cli.helpOptionSet).toMatchSnapshot();
    expect(sub.helpOptionSet).toMatchSnapshot();
  });
});

describe('integration via node child process', () => {
  it('base', async () => {
    const stdout = await Run('./test/fixture/base.mjs');
    expect(stdout).toMatchSnapshot();
  });

  it('help', async () => {
    const stdout = await Run('./test/fixture/base.mjs', '-h');
    expect(stdout).toMatchSnapshot();
  });

  it('leaf command without action prints help', async () => {
    const stdout = await Run('./test/fixture/leaf.mjs', 'ping');
    expect(stdout).toMatchSnapshot();
  });

  it('deep', async () => {
    const stdout = await Run('./test/fixture/deep.mjs');
    expect(stdout).toMatchSnapshot();
  });

  it('okay', async () => {
    const stdout = await Run('./test/fixture/okay.mjs', '-h');
    expect(stdout).toMatchSnapshot();
  });

  it('fail', async () => {
    await Run('./test/fixture/fail.mjs')
      .then(() => {
        throw new Error('should fail');
      })
      .catch((error: { info: string[] }) => {
        expect(error.info).toMatchSnapshot();
      });
  });

  it('command action with force option', async () => {
    const stdout = await Run(
      './test/fixture/command-action.mjs',
      'test',
      '--force',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('command action with level option', async () => {
    const stdout = await Run(
      './test/fixture/command-action.mjs',
      'test',
      '--level',
      'advanced',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('command action without options', async () => {
    const stdout = await Run('./test/fixture/command-action.mjs', 'test');
    expect(stdout).toMatchSnapshot();
  });

  it('command help with options', async () => {
    const stdout = await Run(
      './test/fixture/command-action.mjs',
      'test',
      '--help',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('nested subcommand with inherited options', async () => {
    const stdout = await Run(
      './test/fixture/subcommand.mjs',
      'deploy',
      'rollout',
      'api',
      '--env',
      'prod',
      '--fast',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('subcommand alias routes to canonical child', async () => {
    const stdout = await Run(
      './test/fixture/subcommand.mjs',
      'deploy',
      'go',
      'api',
      '--env',
      'prod',
      '--fast',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('parsed resolves the canonical leaf when invoked via an alias', async () => {
    const stdout = await Run(
      './test/fixture/parsed-alias.mjs',
      'deploy',
      'go',
      'api',
      '--env',
      'prod',
      '--fast',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('subcommand help lists nested command', async () => {
    const stdout = await Run('./test/fixture/subcommand.mjs', 'deploy', '-h');
    expect(stdout).toMatchSnapshot();
  });

  it('three-level subcommand reads merged ancestor options', async () => {
    const stdout = await Run(
      './test/fixture/subcommand-tree.mjs',
      'a',
      'b',
      'c',
      'x',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('explicit flags override ancestor defaults at the leaf', async () => {
    const stdout = await Run(
      './test/fixture/subcommand-tree.mjs',
      'a',
      'b',
      'c',
      'x',
      '--mode',
      'm',
      '--shared',
      'zzz',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('parent without leaf lists subcommands on stderr', async () => {
    await Run('./test/fixture/subcommand.mjs', 'deploy')
      .then(() => {
        throw new Error('should write subcommands to stderr');
      })
      .catch((error: { info: string[] }) => {
        expect(error.info).toMatchSnapshot();
      });
  });

  it('mid-level help lists its subcommands', async () => {
    const stdout = await Run('./test/fixture/subcommand-tree.mjs', 'a', '-h');
    expect(stdout).toMatchSnapshot();
  });

  it('mid-level help lists its own options and subcommand', async () => {
    const stdout = await Run(
      './test/fixture/subcommand-tree.mjs',
      'a',
      'b',
      '-h',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('async action is awaited before setup resolves', async () => {
    const stdout = await Run('./test/fixture/async-action.mjs', 'slow');
    expect(stdout).toMatchSnapshot();
  });

  it('parsed reports the matched subcommand name and its args', async () => {
    const stdout = await Run(
      './test/fixture/parsed.mjs',
      'greet',
      'World',
      '--loud',
    );
    expect(stdout).toMatchSnapshot();
  });

  it('exits with code 1 on an unknown command', async () => {
    await expect(
      Run('./test/fixture/command-action.mjs', 'nope'),
    ).rejects.toMatchObject({
      code: 1,
      info: ["error: unknown command 'nope'"],
    });
  });

  it('exits with code 1 on an unknown option', async () => {
    await expect(
      Run('./test/fixture/command-action.mjs', 'test', '--bogus'),
    ).rejects.toMatchObject({
      code: 1,
      info: ["error: unknown option '--bogus'"],
    });
  });

  it('exits with code 1 on a missing required argument', async () => {
    await expect(
      Run('./test/fixture/subcommand.mjs', 'deploy', 'rollout'),
    ).rejects.toMatchObject({
      code: 1,
      info: ["error: missing required argument 'name'"],
    });
  });

  it('exits with code 1 and prints help when subcommands are available but missing', async () => {
    await expect(Run('./test/fixture/subcommand.mjs')).rejects.toMatchObject({
      code: 1,
      info: expect.arrayContaining([
        'cheetor/<version>',
        'Commands:',
        '  deploy [options]  Deploy things',
      ]),
    });
  });
});

describe('public authoring types', () => {
  it('are importable and usable by consumers', () => {
    const pkg: Pkg = { name: 'cli', version: '1.0.0' };
    const optionConfig: OptionConfig = { default: 'basic' };
    const verbose: OptionSpec = ['-v, --verbose', 'Verbose output'];
    const readonlyModule = {
      command: 'build <target>',
      describe: 'Build a target',
      options: [verbose, ['--level <level>', 'Level', optionConfig]] as const,
      action: () => {},
    } satisfies Module;
    const commandModule: Module = {
      command: 'build <target>',
      describe: 'Build a target',
      options: [verbose],
      action: () => {},
    };
    const parsed: Parsed = { name: 'build', args: ['app'], options: {} };
    const setupTypes = async () => {
      const cli = new Cheetor(pkg);
      const parsedResult: Parsed = await cli.setup();
      const textResult: string = await cli.setup(() => 'ok');
      const asyncResult: string = await cli.setup(async () => 'async');
      return [parsedResult, textResult, asyncResult];
    };

    const cheetor = new Cheetor(pkg)
      .command(commandModule)
      .command(readonlyModule);

    expect(cheetor).toBeInstanceOf(Cheetor);
    expect(configureCli).toBeTypeOf('function');
    expect(setupTypes).toBeTypeOf('function');
    expect(parsed.name).toBe('build');
    expect(optionConfig.default).toBe('basic');
  });
});

describe('package entry points', () => {
  it('maps the entry to a typed ESM build for resolvers', () => {
    expect(pkgData.exports['.']).toEqual({
      types: './dist/index.d.mts',
      default: './dist/index.mjs',
    });
    expect(pkgData.main).toBe('dist/index.mjs');
    expect(pkgData.types).toBe('dist/index.d.mts');
    expect(pkgData.sideEffects).toBe(false);
  });
});
