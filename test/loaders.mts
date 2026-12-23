import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import type { Cli, Parsed } from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

import { withArgv } from './helper/argv.mts';

const FIXTURE = new URL('./fixture/', import.meta.url).href;

function findCommand(root: Cli, name: string) {
  return root.commands.find((entry) => entry.name() === name);
}

async function runLoaders(
  argv: string[],
  build: (cheetor: Cheetor) => Cheetor,
): Promise<{ root: Cli; parsed: Parsed }> {
  let root: Cli | undefined;
  const parsed = await withArgv(['node', 'prog', ...argv], () =>
    build(new Cheetor({ name: 'prog' }, FIXTURE))
      .config((cli) => {
        root = cli;
        return cli;
      })
      .setup(),
  );

  if (!root) {
    throw new Error('missing cli');
  }

  return { root, parsed };
}

async function runSilent(
  argv: string[],
  build: (cheetor: Cheetor) => Cheetor,
  root: string | URL = FIXTURE,
): Promise<Cli> {
  let cli: Cli | undefined;
  await withArgv(['node', 'prog', ...argv], () =>
    build(new Cheetor({ name: 'prog' }, root))
      .config((instance) => {
        cli = instance;
        return instance;
      })
      .setup(() => 'handled'),
  );

  if (!cli) {
    throw new Error('missing cli');
  }

  return cli;
}

async function silenceLog<T>(run: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});

  try {
    return await run();
  } finally {
    log.mockRestore();
  }
}

describe('command loaders with real Commander', () => {
  it('commandFrom registers a module command', async () => {
    await silenceLog(async () => {
      const { root, parsed } = await runLoaders(
        ['test', '--force', '--level', 'advanced'],
        (cheetor) => cheetor.commandFrom('./command.mjs'),
      );
      const command = findCommand(root, 'test');
      expect(command?.description()).toBe('command test');
      expect(command?.options.map((option) => option.flags)).toEqual([
        '-f, --force',
        '--level <level>',
      ]);
      expect(parsed).toEqual({
        name: 'test',
        args: [],
        options: { force: true, level: 'advanced' },
      });
    });
  });

  it('commandFrom registers a default-exported command module', async () => {
    const { root, parsed } = await runLoaders(
      ['defaulted', '--flag'],
      (cheetor) => cheetor.commandFrom('./default-command.mjs'),
    );
    const command = findCommand(root, 'defaulted');
    expect(command?.description()).toBe('default export command');
    expect(parsed).toEqual({
      name: 'defaulted',
      args: [],
      options: { flag: true },
    });
  });

  it('commandFrom ignores runtime default export alongside named command fields', async () => {
    const { root, parsed } = await runLoaders(['named'], (cheetor) =>
      cheetor.commandFrom('./namespace-default.mjs'),
    );
    const command = findCommand(root, 'named');
    expect(command?.description()).toBe('Named command with default export');
    expect(parsed).toEqual({ name: 'named', args: [], options: {} });
  });

  it('loads a CJS command module through commandFrom and commandSafe', async () => {
    for (const method of ['commandFrom', 'commandSafe'] as const) {
      const { root, parsed } = await runLoaders(['cjs'], (cheetor) =>
        cheetor[method]('./cjs-command.cjs'),
      );
      const command = findCommand(root, 'cjs');
      expect(command?.description()).toBe('CJS command');
      expect(parsed).toEqual({ name: 'cjs', args: [], options: {} });
    }
  });

  it('commandFrom rejects a module without a command', async () => {
    await withArgv(['node', 'prog'], async () => {
      await expect(
        new Cheetor({ name: 'prog' }, FIXTURE)
          .commandFrom('./nocommand.mjs')
          .setup(),
      ).rejects.toThrow(
        'cheetor: command module "./nocommand.mjs" does not export a command',
      );
    });
  });

  it('commandFrom rejects a default export without a command', async () => {
    await withArgv(['node', 'prog'], async () => {
      await expect(
        new Cheetor({ name: 'prog' }, FIXTURE)
          .commandFrom('./default-undefined.mjs')
          .setup(),
      ).rejects.toThrow(
        'cheetor: command module "./default-undefined.mjs" does not export a command',
      );
    });
  });

  it('reports invalid command module exports with the module path', async () => {
    await withArgv(['node', 'prog'], async () => {
      const error = (await new Cheetor({ name: 'prog' }, FIXTURE)
        .commandFrom('./invalid-default.mjs')
        .setup()
        .catch((error_: unknown) => error_)) as Error & { cause?: unknown };
      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe(
        'cheetor: command module "./invalid-default.mjs" is invalid: command() expects a command name string or a module object',
      );
      expect(error.cause).toBeInstanceOf(TypeError);
      await expect(
        new Cheetor({ name: 'prog' }, FIXTURE)
          .commandSafe('./invalid-default.mjs')
          .setup(),
      ).rejects.toThrow(
        'cheetor: command module "./invalid-default.mjs" is invalid: command() expects a command name string or a module object',
      );
    });
  });

  it('preserves non-Error module failures as error causes', async () => {
    await withArgv(['node', 'prog'], async () => {
      const error = (await new Cheetor({ name: 'prog' }, FIXTURE)
        .commandFrom('./throwing-default.mjs')
        .setup()
        .catch((error_: unknown) => error_)) as Error & { cause?: unknown };
      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe(
        'cheetor: command module "./throwing-default.mjs" is invalid: module getter failed',
      );
      expect(error.cause).toBe('module getter failed');
    });
  });

  it('commandFrom accepts an absolute local path', async () => {
    await silenceLog(async () => {
      const filePath = fileURLToPath(
        new URL('./fixture/command.mjs', import.meta.url),
      );
      const root = await runSilent(['test'], (cheetor) =>
        cheetor.commandFrom(filePath),
      );
      expect(findCommand(root, 'test')?.description()).toBe('command test');
    });
  });

  it('commandSafe registers a module command when present', async () => {
    await silenceLog(async () => {
      const root = await runSilent(['test'], (cheetor) =>
        cheetor.commandSafe('./command.mjs'),
      );
      expect(findCommand(root, 'test')?.name()).toBe('test');
    });
  });

  it('commandFrom handles a module without description', async () => {
    const root = await runSilent(
      ['nondesc'],
      (cheetor) => cheetor.commandFrom('./deep/nondesc.mjs'),
      new URL('./fixture/', import.meta.url),
    );
    expect(findCommand(root, 'nondesc')?.description()).toBe('');
  });

  it('commandSafe keeps cli when module has no command', async () => {
    const root = await runSilent([], (cheetor) =>
      cheetor.commandSafe('./nocommand.mjs'),
    );
    expect(root.commands).toHaveLength(0);
  });

  it('commandSafe handles a module without description', async () => {
    const root = await runSilent(['nondesc'], (cheetor) =>
      cheetor.commandSafe('./deep/nondesc.mjs'),
    );
    expect(findCommand(root, 'nondesc')?.description()).toBe('');
  });

  it('commandSafe keeps cli when module is missing', async () => {
    const root = await runSilent([], (cheetor) =>
      cheetor.commandSafe('./__missing__.mjs'),
    );
    expect(root.commands).toHaveLength(0);
  });

  it('wraps command module load failures with context and cause', async () => {
    for (const method of ['commandFrom', 'commandSafe'] as const) {
      await withArgv(['node', 'prog'], async () => {
        const error = (await new Cheetor({ name: 'prog' }, FIXTURE)
          [method]('./throws.mjs')
          .setup()
          .catch((error_: unknown) => error_)) as Error & { cause?: unknown };
        expect(error).not.toBeInstanceOf(TypeError);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe(
          'cheetor: command module "./throws.mjs" failed to load: boom',
        );
        expect(error.cause).toBeInstanceOf(Error);
        expect((error.cause as Error).message).toBe('boom');
      });
    }
  });

  it('commandSmart registers a module command when present', async () => {
    const root = await runSilent(['smart'], (cheetor) =>
      cheetor.commandSmart(() => ({
        command: 'smart',
        describe: 'command smart',
      })),
    );
    expect(findCommand(root, 'smart')?.description()).toBe('command smart');
  });

  it('commandSmart awaits an async module factory', async () => {
    const root = await runSilent(['smart'], (cheetor) =>
      cheetor.commandSmart(async () => ({
        command: 'smart',
        describe: 'command smart',
      })),
    );
    expect(findCommand(root, 'smart')?.description()).toBe('command smart');
  });

  it('commandSmart handles a module without description', async () => {
    const root = await runSilent(['nondesc'], (cheetor) =>
      cheetor.commandSmart(() => ({ command: 'nondesc' })),
    );
    expect(findCommand(root, 'nondesc')?.description()).toBe('');
  });

  it('commandSmart registers module options and action', async () => {
    const action = vi.fn();
    const { root, parsed } = await runLoaders(['smart', '--force'], (cheetor) =>
      cheetor.commandSmart(() => ({
        command: 'smart',
        describe: 'command smart',
        options: [['-f, --force', 'Force mode']],
        action,
      })),
    );
    const smart = findCommand(root, 'smart');
    expect(smart?.options.map((option) => option.flags)).toEqual([
      '-f, --force',
    ]);
    expect(action).toHaveBeenCalledWith({ force: true });
    expect(parsed).toEqual({
      name: 'smart',
      args: [],
      options: { force: true },
    });
  });

  it('commandSmart rejects a module without command field', async () => {
    await withArgv(['node', 'prog'], async () => {
      await expect(
        new Cheetor({ name: 'prog' }, FIXTURE)
          .commandSmart(() => ({ describe: 'no command here' }) as never)
          .setup(),
      ).rejects.toThrow('command module must define a string "command"');
    });
  });

  it('wraps commandSmart factory failures with context and cause', async () => {
    await withArgv(['node', 'prog'], async () => {
      const error = (await new Cheetor({ name: 'prog' }, FIXTURE)
        .commandSmart(() => {
          throw new Error('factory boom');
        })
        .setup()
        .catch((error_: unknown) => error_)) as Error & { cause?: unknown };
      expect(error).not.toBeInstanceOf(TypeError);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe(
        'cheetor: commandSmart() factory failed: factory boom',
      );
      expect(error.cause).toBeInstanceOf(Error);
      expect((error.cause as Error).message).toBe('factory boom');
    });
  });

  it('commandSmart keeps cli when func returns nothing', async () => {
    const root = await runSilent([], (cheetor) =>
      cheetor.commandSmart(() => undefined),
    );
    expect(root.commands).toHaveLength(0);
  });

  it('loads module commands in parallel while preserving registration order', async () => {
    const root = await runSilent(['alpha'], (cheetor) =>
      cheetor.commandFrom('./parallel-a.mjs').commandFrom('./parallel-b.mjs'),
    );
    const { timings } = (await import(
      new URL('./fixture/parallel-timing.mjs', import.meta.url).href
    )) as {
      timings: Record<
        'alpha' | 'beta',
        { startedAt: number; finishedAt: number }
      >;
    };
    expect(timings.beta.startedAt).toBeLessThan(timings.alpha.finishedAt);
    expect(root.commands.map((entry) => entry.name())).toEqual([
      'alpha',
      'beta',
    ]);
  });

  it('allows bare loader paths without a directory root', async () => {
    await withArgv(['node', 'prog'], async () => {
      await expect(
        new Cheetor({ name: 'prog' }, import.meta.url)
          .commandFrom('node:path')
          .setup(),
      ).rejects.toThrow(
        'cheetor: command module "node:path" does not export a command',
      );
    });
  });
});
