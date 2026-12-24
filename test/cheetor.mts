import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  importFrom,
  importFromSafe,
  isMissingTargetError,
} from '../src/lib.mts';
import type { Module, SubcommandBuilder } from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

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
  helpTexts: FakeHelpText[];
  commands: FakeCommand[];
  options: FakeOption[];
  _aliasList: string[];
  actionCalls: unknown[];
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
  alias(a: string): FakeCommand;
  hook(event: string, listener: unknown): FakeCommand;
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
      helpTexts: [],
      commands: [],
      options: [],
      _aliasList: [],
      actionCalls: [],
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
      helpOption() {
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
      alias(a: string) {
        cmd._aliasList.push(a);
        return cmd;
      },
      hook() {
        return cmd;
      },
      optsWithGlobals() {
        return {};
      },
      parseAsync() {
        return Promise.resolve(cmd);
      },
    };

    created.push(cmd);
    return cmd;
  }

  return { created, make };
});

// Engine behavior is covered by real Commander in commander.mts/help.mts; this
// fake stays focused on synchronous validation and tree-wiring assertions.
vi.mock('commander', () => ({
  // `make` is a plain function declaration, so `new Command(name)` constructs
  // the fake (a function returning an object yields that object).
  Command: h.make,
  program: h.make(),
}));
const FIXTURE = new URL('./fixture/', import.meta.url).href;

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

function expectBuilderError(
  invoke: (node: SubcommandBuilder) => unknown,
  message: string,
): void {
  const { c } = makeCheetor({ name: 'test' });

  expect(() =>
    c.command('wrap', 'w', (node) => {
      invoke(node);
    }),
  ).toThrow(message);
}

function expectModuleError(moduleValue: unknown, message: string): void {
  const { c } = makeCheetor({ name: 'test' });

  expect(() => c.command(moduleValue as never)).toThrow(message);
}

function expectTypeError(run: () => unknown, message: string | RegExp): void {
  let error: unknown;

  try {
    run();
  } catch (error_) {
    error = error_;
  }

  expect(error).toBeInstanceOf(TypeError);

  const actual = (error as Error).message;

  if (typeof message === 'string') {
    expect(actual).toBe(`cheetor: ${message}`);
    return;
  }

  expect(actual).toMatch(message);
}

describe('lib', () => {
  it('importFrom with relative path', async () => {
    const mod = await importFrom<{ command: string; describe: string }>(
      './command.mjs',
      FIXTURE,
    );
    expect(mod.command).toBe('test');
  });

  it('importFrom with relative path and root without trailing slash', async () => {
    const mod = await importFrom<{ command: string; describe: string }>(
      './command.mjs',
      new URL('./fixture', import.meta.url).href,
    );
    expect(mod.command).toBe('test');
  });

  it('importFrom with bare path', async () => {
    const mod = await importFrom<typeof import('node:path')>('node:path');
    expect(typeof mod.join).toBe('function');
  });

  it('importFrom with absolute local path', async () => {
    const filePath = fileURLToPath(
      new URL('./fixture/command.mjs', import.meta.url),
    );
    const mod = await importFrom<{ command: string }>(filePath);
    expect(mod.command).toBe('test');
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

  it('importFromSafe rethrows missing transitive imports', async () => {
    await expect(
      importFromSafe('./broken-import.mjs', FIXTURE),
    ).rejects.toMatchObject({ code: 'ERR_MODULE_NOT_FOUND' });
  });

  it('importFromSafe rethrows non-module errors', async () => {
    await expect(importFromSafe('./throws.mjs', FIXTURE)).rejects.toThrow(
      'boom',
    );
  });

  it('isMissingTargetError only matches the requested target', () => {
    const target = new URL('./fixture/command.mjs', import.meta.url).href;
    const targetPath = fileURLToPath(target);
    const missing = (
      message: string,
      url?: string,
      code = 'ERR_MODULE_NOT_FOUND',
    ) => {
      const error = new Error(message);
      Object.assign(error, { code });

      if (url !== undefined) {
        Object.assign(error, { url });
      }

      return error;
    };

    expect(isMissingTargetError(null, target)).toBe(false);
    expect(isMissingTargetError(new Error('plain'), target)).toBe(false);
    expect(
      isMissingTargetError(missing('other', target, 'ERR_OTHER'), target),
    ).toBe(false);
    expect(isMissingTargetError(missing('target', target), target)).toBe(true);
    expect(
      isMissingTargetError(
        missing('dependency', 'file:///dependency.mjs'),
        target,
      ),
    ).toBe(false);
    expect(
      isMissingTargetError(
        missing(`Cannot find module '${target}' imported from x`),
        target,
      ),
    ).toBe(true);
    expect(
      isMissingTargetError(
        missing(`Cannot find module '${targetPath}' imported from x`),
        target,
      ),
    ).toBe(true);
    expect(
      isMissingTargetError(
        missing("Cannot find module 'other' imported from x"),
        target,
      ),
    ).toBe(false);
    expect(
      isMissingTargetError(
        missing("Cannot find package 'pkg' imported from x"),
        'pkg',
      ),
    ).toBe(true);
    expect(
      isMissingTargetError(
        missing("Cannot find module 'pkg' imported from x"),
        'pkg',
      ),
    ).toBe(true);
    expect(
      isMissingTargetError(
        missing("Cannot find module 'pkg' imported from x"),
        'other',
      ),
    ).toBe(false);
    expect(
      isMissingTargetError(
        missing("Cannot find module 'x' imported from y"),
        'file:///%',
      ),
    ).toBe(false);
    expect(isMissingTargetError(missing('no quoted module'), target)).toBe(
      false,
    );
  });
});

describe('Cheetor constructor', () => {
  it('extracts metadata from pkg object', () => {
    const { c } = makeCheetor({
      name: 'cheetor',
      homepage: 'https://www.npmjs.com/package/cheetor',
      repository: 'https://github.com/Airkro/cheetor',
    });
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

  it('normalizes github repository URL variants and rejects malformed values', () => {
    const cases: [string, string][] = [
      ['https://github.com/a/b/', 'https://github.com/a/b'],
      ['  https://github.com/a/b  ', 'https://github.com/a/b'],
      ['https://github.com/a/b', 'https://github.com/a/b'],
      ['https://GITHUB.COM/a/b', 'https://github.com/a/b'],
      ['git+http://github.com/a/b.git', 'https://github.com/a/b'],
      ['git+https://github.com/a/b.git', 'https://github.com/a/b'],
      ['git@github.com:a/b.git', 'https://github.com/a/b'],
      ['ssh://git@github.com/a/b.git', 'https://github.com/a/b'],
      ['git://github.com/a/b.git', 'https://github.com/a/b'],
      ['git+ssh://git@github.com/a/b.git', 'https://github.com/a/b'],
      ['github:a/b', 'https://github.com/a/b'],
      ['github:a/b.git', 'https://github.com/a/b'],
      ['github:a/b/', 'https://github.com/a/b'],
      ['github:my-org/my.repo', 'https://github.com/my-org/my.repo'],
      ['https://github.com/a/b.git/', 'https://github.com/a/b'],
      ['git@github.com:a', ''],
      ['https://gitlab.com/a/b', ''],
      ['https://github.com/a/b/c', ''],
      ['https://github.com//a/b', ''],
      [' '.repeat(3), ''],
    ];

    for (const [repository, expected] of cases) {
      const { c } = makeCheetor({ repository });
      expect(c.repository).toBe(expected);
    }
  });

  it('ignores an undefined repository url', () => {
    const { c } = makeCheetor({ repository: { url: undefined } });
    expect(c.repository).toBe('');
  });

  it('exposes metadata as read-only properties', () => {
    const { c } = makeCheetor({
      homepage: 'https://site.com',
      repository: 'github:a/b',
    });
    expect(c.root).toBe(import.meta.url);
    expect(c.version).toBeUndefined();
    expect(() => {
      (c as { repository: string }).repository = 'https://example.com';
    }).toThrow(TypeError);
    expect(() => {
      (c as { site: string }).site = 'https://example.com';
    }).toThrow(TypeError);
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
    expectTypeError(
      () => new Cheetor('../package.json' as never),
      'Cheetor constructor expects a parsed package.json object, not a path',
    );
  });

  it('rejects non-plain package objects', () => {
    for (const invalid of [null, 123, [], new Date(), () => {}]) {
      expectTypeError(
        () => new Cheetor(invalid as never),
        'Cheetor constructor expects a parsed package.json object, not a path',
      );
    }

    const nullPrototype = Object.assign(Object.create(null) as object, {
      name: 'null-proto',
    });
    const { cli } = makeCheetor(nullPrototype as never);
    expect(cli.name()).toBe('null-proto');
  });

  it('rejects malformed package metadata with cheetor errors', () => {
    const cases: Array<[unknown, string]> = [
      [{ name: 123 }, 'package name must be a string'],
      [{ name: '' }, 'package name must not be empty'],
      [{ name: ' '.repeat(3) }, 'package name must not be empty'],
      [{ version: 123 }, 'package version must be a string'],
      [{ homepage: 123 }, 'package homepage must be a string'],
      [{ repository: 123 }, 'package repository must be a string or an object'],
      [
        { repository: null },
        'package repository must be a string or an object',
      ],
      [{ repository: [] }, 'package repository must be a string or an object'],
      [{ repository: { url: 123 } }, 'package repository url must be a string'],
      [{ bin: 123 }, 'package bin must be a string or an object'],
      [{ bin: null }, 'package bin must be a string or an object'],
      [{ bin: [] }, 'package bin must be a string or an object'],
      [{ bin: ' '.repeat(3) }, 'package bin must not be empty'],
      [
        { bin: ' cli.js ' },
        'package bin must not have leading or trailing whitespace',
      ],
      [{ bin: {} }, 'package bin must define at least one executable'],
      [{ bin: { ' ': 'cli.js' } }, 'package bin names must not be empty'],
      [
        { bin: { 'my cli': 'cli.js' } },
        'package bin names must not contain whitespace',
      ],
      [{ bin: { cli: 123 } }, 'package bin values must be strings'],
      [{ bin: { cli: ' '.repeat(3) } }, 'package bin values must not be empty'],
      [
        { bin: { cli: ' cli.js ' } },
        'package bin values must not have leading or trailing whitespace',
      ],
    ];

    for (const [pkg, message] of cases) {
      expectTypeError(() => new Cheetor(pkg as never), message);
    }
  });
});

describe('Cheetor methods', () => {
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

  it('command requires inline modules to define a command', () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    expect(() => c.command({ describe: 'no command here' } as never)).toThrow(
      'command module must define a string "command"',
    );
    expect(cli.commands.length).toBe(0);
  });

  it('rejects duplicate top-level command names', async () => {
    const { c } = makeCheetor({ name: 'test' });
    c.command('dup', 'First');
    c.command('dup', 'Second');
    await expect(c.setup()).rejects.toThrow('duplicate command "dup"');
  });

  it('rejects conflicting top-level command aliases', async () => {
    const cases: Array<[(cheetor: Cheetor) => unknown, string]> = [
      [
        (cheetor) => {
          cheetor.command('first', 'First');
          cheetor.command('second', 'Second', (second) => {
            second.alias('first');
          });
        },
        'command alias "first" conflicts with command "first"',
      ],
      [
        (cheetor) => {
          cheetor.command('first', 'First', (first) => {
            first.alias('second');
          });
          cheetor.command('second', 'Second');
        },
        'command "second" conflicts with an alias of "first"',
      ],
      [
        (cheetor) => {
          cheetor.command('first', 'First', (first) => {
            first.alias('go');
          });
          cheetor.command('second', 'Second', (second) => {
            second.alias('go');
          });
        },
        'duplicate command alias "go"',
      ],
    ];

    for (const [build, message] of cases) {
      const { c } = makeCheetor({ name: 'test' });
      build(c);
      await expect(c.setup()).rejects.toThrow(message);
    }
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
    for (const invalid of [
      null,
      123,
      false,
      undefined,
      [],
      Object.assign(() => {}, { command: 'fn' }),
    ]) {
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
    expect(() => c.command(' '.repeat(3))).toThrow(
      'command name must not be empty',
    );
    expect(() => c.command('-serve')).toThrow(
      'command name must not start with "-"',
    );
    expect(() => c.command('  -serve')).toThrow(
      'command name must not start with "-"',
    );
  });

  it('command rejects yargs-style module fields', () => {
    expectModuleError(
      {
        command: 'legacy',
        builder: () => {},
        handler: () => {},
      },
      'yargs-style module fields "builder"/"handler" are not supported',
    );
  });

  it('command rejects a non-string module command', () => {
    expectModuleError(
      { command: ['a', 'b'] },
      'module "command" must be a string',
    );
  });

  it('command rejects unsupported option config keys', () => {
    expectModuleError(
      {
        command: 'build',
        options: [['-f, --force', 'Force', { alias: 'f' }]],
      },
      'unsupported option config key(s): alias',
    );
  });

  it('command rejects invalid module fields', () => {
    const cases: Array<[unknown, string]> = [
      [{ command: '  ' }, 'command name must not be empty'],
      [{ command: '-x' }, 'command name must not start with "-"'],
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
      [
        { command: 'x', descript: 'Typo field' },
        'unsupported module field(s): descript',
      ],
      [
        { command: 'x', default: { command: 'y' } },
        'unsupported module field(s): default',
      ],
    ];
    for (const [moduleValue, message] of cases) {
      expectModuleError(moduleValue, message);
    }
  });

  it('command rejects invalid builder calls', () => {
    const cases: Array<[(node: SubcommandBuilder) => unknown, string]> = [
      [(node) => node.command(123 as never), 'command name must be a string'],
      [(node) => node.command(' '.repeat(3)), 'command name must not be empty'],
      [
        (node) => node.command('-child'),
        'command name must not start with "-"',
      ],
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
        (node) => node.option('--x', 'd', [] as never),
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
      [(node) => node.alias(' '.repeat(3)), 'command alias must not be empty'],
      [
        (node) => node.alias('a b'),
        'command alias must not contain whitespace',
      ],
      [(node) => node.alias('-a'), 'command alias must not start with "-"'],
      [(node) => node.alias('--help'), 'command alias must not start with "-"'],
      [
        (node) => node.description(123 as never),
        'command description must be a string',
      ],
    ];
    for (const [invoke, message] of cases) {
      expectBuilderError(invoke, message);
    }
  });

  it('rejects reserved built-in option flags', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.command('run', 'Run', (node) => node.option('-h, --help', 'Help')),
    ).toThrow('option flag "-h" is reserved');
    expectModuleError(
      {
        command: 'mod',
        options: [['-h', 'Help']],
      },
      'option flag "-h" is reserved',
    );

    const { c: versioned } = makeCheetor({
      name: 'test',
      version: '1.0.0',
    });
    expect(() =>
      versioned.command('run', 'Run', (node) =>
        node.option('-v, --version', 'Version'),
      ),
    ).toThrow('option flag "-v" is reserved');
    expect(() =>
      versioned.command('run', 'Run', (node) =>
        node.option('--version', 'Version'),
      ),
    ).toThrow('option flag "--version" is reserved');

    const { c: unversioned } = makeCheetor({ name: 'test' });
    expect(() =>
      unversioned.command('run', 'Run', (node) =>
        node.option('-v, --verbose', 'Verbose'),
      ),
    ).not.toThrow();
  });

  it('checks reserved flags split by whitespace or pipe', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.command('run', 'Run', (node) => node.option('-x --help', 'Help')),
    ).toThrow('option flag "--help" is reserved');
  });

  it('rejects malformed and duplicate option flags', () => {
    const cases: Array<[(node: SubcommandBuilder) => unknown, string]> = [
      [
        (node) => node.option('--', 'Bad'),
        'option name must be a flag starting with "-"',
      ],
      [
        (node) => node.option('<value>', 'Bad'),
        'option name must be a flag starting with "-"',
      ],
      [(node) => node.option('-ab', 'Bad'), 'malformed option flag "-ab"'],
      [
        (node) => node.option('--foo=<bar>', 'Bad'),
        'malformed option flag "--foo=<bar>"',
      ],
      [
        (node) => node.option('-a, -b', 'Bad'),
        'option name must define at most two flags, including at most one short flag',
      ],
      [
        (node) => node.option('--one, --two, --three', 'Bad'),
        'option name must define at most two flags, including at most one short flag',
      ],
      [
        (node) => {
          node.option('-f, --force', 'Force');
          node.option('--force', 'Force again');
        },
        'duplicate option flag "--force"',
      ],
      [
        (node) => {
          node.option('-f --force', 'Force');
          node.option('--force', 'Force again');
        },
        'duplicate option flag "--force"',
      ],
      [
        (node) => {
          node.option('-f | --force', 'Force');
          node.option('--force', 'Force again');
        },
        'duplicate option flag "--force"',
      ],
      [
        (node) => node.option('-f, -f', 'Force twice'),
        'duplicate option flag "-f"',
      ],
      [
        (node) => {
          node.option('-f', 'Force');
          node.option('-f', 'Force again');
        },
        'duplicate option flag "-f"',
      ],
    ];

    for (const [invoke, message] of cases) {
      expectBuilderError(invoke, message);
    }
  });

  it('rejects conflicting command aliases', () => {
    const cases: Array<[(parent: SubcommandBuilder) => unknown, string]> = [
      [
        (parent) => {
          parent.command('child', 'Child', (child) => {
            child.alias('child');
          });
        },
        'command alias "child" must differ from the command name',
      ],
      [
        (parent) => {
          parent.command('child', 'Child', (child) => {
            child.alias('go');
            child.alias('go');
          });
        },
        'duplicate command alias "go"',
      ],
      [
        (parent) => {
          parent.command('first', 'First', (first) => {
            first.alias('second');
          });
          parent.command('second', 'Second');
        },
        'command "second" conflicts with an alias of "first"',
      ],
      [
        (parent) => {
          parent.command('first', 'First');
          parent.command('second', 'Second', (second) => {
            second.alias('first');
          });
        },
        'command alias "first" conflicts with command "first"',
      ],
      [
        (parent) => {
          parent.command('first', 'First', (first) => {
            first.alias('go');
          });
          parent.command('second', 'Second', (second) => {
            second.alias('go');
          });
        },
        'duplicate command alias "go"',
      ],
    ];

    for (const [invoke, message] of cases) {
      expectBuilderError(invoke, message);
    }
  });

  it('accepts distinct command aliases', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('top', 'Top', (node) => {
      node.alias('t');
    });
    c.command('parent', 'Parent', (parent) => {
      parent.command('a', 'A', (node) => {
        node.alias('x');
      });
      parent.command('b', 'B', (node) => {
        node.alias('y');
      });
    });
    await c.setup();
    expect(command(findChild(cli, 'top'))._aliasList).toEqual(['t']);
    const parent = command(findChild(cli, 'parent'));
    expect(command(findChild(parent, 'a'))._aliasList).toEqual(['x']);
    expect(command(findChild(parent, 'b'))._aliasList).toEqual(['y']);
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
    expect(() => c.commandFrom('')).toThrow('command path must not be empty');
    expect(() => c.commandSafe(' '.repeat(3))).toThrow(
      'command path must not be empty',
    );
    expect(() => c.website(123 as never)).toThrow('website must be a string');
    expect(() => c.config(123 as never)).toThrow(
      'config callback must be a function',
    );
  });

  it('rejects an invalid setup action before starting', async () => {
    const { c } = makeCheetor({ name: 'test' });
    expectTypeError(
      () => c.setup(123 as never),
      'setup action must be a function',
    );
    expectTypeError(
      () => c.setup(null as never),
      'setup action must be a function',
    );
    expectTypeError(
      () => c.setup([] as never),
      'setup action must be a function',
    );
    await expect(c.setup()).resolves.toEqual({
      name: 'test',
      args: [],
      options: {},
    });
  });

  it('validates setup options before starting', async () => {
    const { c } = makeCheetor({ name: 'test' });
    const cases: Array<[() => unknown, string]> = [
      [
        () => c.setup({ argv: 'node' } as never),
        'setup argv must be an array of strings',
      ],
      [
        () => c.setup({ argv: ['node', 1] } as never),
        'setup argv must be an array of strings',
      ],
      [
        () => c.setup({ argv: 123 } as never),
        'setup argv must be an array of strings',
      ],
      [
        () => c.setup({ argv: Array.from({ length: 2 }) as never }),
        'setup argv must be an array of strings',
      ],
      [
        () => c.setup({ argv: [] } as never),
        'setup argv must contain at least two entries (node and script)',
      ],
      [
        () => c.setup({ argv: ['node'] } as never),
        'setup argv must contain at least two entries (node and script)',
      ],
      [
        () => c.setup({ extra: true } as never),
        'unsupported setup option(s): extra',
      ],
      [
        () => c.setup(() => 'ok', null as never),
        'setup options must be an object',
      ],
      [
        () => c.setup(() => 'ok', [] as never),
        'setup options must be an object',
      ],
      [
        () => c.setup(() => 'ok', 'node' as never),
        'setup options must be an object',
      ],
      [
        () => (c.setup as (...args: unknown[]) => unknown)({}, {}),
        'setup options must be provided once',
      ],
      [
        () => c.setup(() => 'ok', { argv: [1] } as never),
        'setup argv must be an array of strings',
      ],
    ];

    for (const [run, message] of cases) {
      expectTypeError(run, message);
    }

    await expect(c.setup({ argv: ['node', 'test'] })).resolves.toEqual({
      name: 'test',
      args: [],
      options: {},
    });

    const { c: defaults } = makeCheetor({ name: 'test' });
    await expect(defaults.setup({})).resolves.toEqual({
      name: 'test',
      args: [],
      options: {},
    });
  });

  it('rejects a config callback without a Commander return value', () => {
    const { c } = makeCheetor({ name: 'test' });
    expectTypeError(
      () => c.config(() => undefined as never),
      'config callback must return the Commander instance',
    );
  });

  it('surfaces config callback errors immediately', () => {
    const { c } = makeCheetor({ name: 'test' });
    expect(() =>
      c.config(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
  });

  it('commandSmart rejects an invalid module returned by the factory', async () => {
    for (const invalid of [
      null,
      123,
      [],
      Object.assign(() => {}, { command: 'fn' }),
    ]) {
      const { c } = makeCheetor({ name: 'test' });
      c.commandSmart(() => invalid as never);
      await expect(c.setup()).rejects.toThrow(
        'command() expects a command name string or a module object',
      );
    }
  });

  it('wraps commandSmart validation errors with context and cause', async () => {
    const { c } = makeCheetor({ name: 'test' });
    c.commandSmart(() => ({ describe: 'missing command' }) as never);
    const error = await c.setup().catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(TypeError);
    expect(error).toHaveProperty(
      'message',
      'cheetor: commandSmart() module is invalid: command module must define a string "command"',
    );
    expect(error).toHaveProperty('cause', expect.any(TypeError));
  });

  it('command rejects yargs-style extra arguments', () => {
    const { c } = makeCheetor({ name: 'test' });
    const call = (...args: unknown[]) => Reflect.apply(c.command, c, args);

    expect(() =>
      call(
        'serve',
        'Serve',
        () => {},
        () => {},
      ),
    ).toThrow('yargs-style command(name, description, builder, handler)');
  });

  it('command rejects description or builder arguments with a module', () => {
    const { c } = makeCheetor({ name: 'test' });
    const call = (...args: unknown[]) => Reflect.apply(c.command, c, args);

    expect(() => call({ command: 'run' }, 'Run')).toThrow(
      'module form of command() does not accept description or builder arguments',
    );
    expect(() => call({ command: 'run' }, undefined, () => {})).toThrow(
      'module form of command() does not accept description or builder arguments',
    );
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
      expectTypeError(run, /^cheetor: /);
    }
  });

  it('rejects relative command loaders when root is not a directory URL', () => {
    const { c } = makeCheetor({ name: 'test' });
    const expected = /^cheetor: root must be a directory URL/;

    for (const run of [
      () => c.commandFrom('./command.mjs'),
      () => c.commandSafe('./command.mjs'),
    ]) {
      expectTypeError(run, expected);
    }

    const invalidRoot = new Cheetor({ name: 'test' }, 'not a directory');
    expectTypeError(() => invalidRoot.commandFrom('./command.mjs'), expected);

    const remoteRoot = new Cheetor({ name: 'test' }, 'https://example.com/');
    expectTypeError(() => remoteRoot.commandFrom('./command.mjs'), expected);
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

  it('rejects changing setup argv after parsing starts', async () => {
    const { c } = makeCheetor({ name: 'test' });
    const first = await c.setup({ argv: ['node', 'test', 'a'] });
    await expect(c.setup({ argv: ['node', 'test', 'a'] })).resolves.toEqual(
      first,
    );
    expect(() => c.setup({ argv: ['node', 'test', 'b'] })).toThrow(
      'cheetor: setup() has already been called; argv cannot be changed after the first setup() call',
    );
    expect(() => c.setup({ argv: ['node', 'test'] })).toThrow(
      'cheetor: setup() has already been called; argv cannot be changed after the first setup() call',
    );
    await expect(c.setup()).resolves.toEqual(first);
  });

  it('recovers registration state after a pre-parse setup failure', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    let attempts = 0;

    c.commandSmart(() => {
      attempts += 1;

      if (attempts === 1) {
        throw new Error('loader boom');
      }

      return { command: 'ready' };
    });

    await expect(c.setup({ argv: ['node', 'test', 'first'] })).rejects.toThrow(
      'loader boom',
    );
    expect(() => c.command('extra')).not.toThrow();
    await expect(
      c.setup({ argv: ['node', 'test', 'second'] }),
    ).resolves.toEqual({
      name: 'test',
      args: [],
      options: {},
    });
    expect(attempts).toBe(2);
    expect(cli.commands.map((entry) => entry._name)).toEqual([
      'ready',
      'extra',
    ]);
  });

  it('keeps parse-time setup failures cached and locked', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    cli.parseAsync = () => Promise.reject(new Error('parse boom'));

    await expect(c.setup()).rejects.toThrow('parse boom');
    await expect(c.setup()).rejects.toThrow('parse boom');
    expect(() => c.command('late')).toThrow('setup() has already been called');
  });

  it('keeps build-time setup failures cached and locked', async () => {
    const { c, cli } = makeCheetor({ name: 'test' });
    c.command('ready');
    cli.command = () => {
      throw new Error('build boom');
    };

    await expect(c.setup()).rejects.toThrow('build boom');
    await expect(c.setup()).rejects.toThrow('build boom');
    expect(() => c.command('late')).toThrow('setup() has already been called');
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
