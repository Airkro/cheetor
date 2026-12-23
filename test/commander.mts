import { describe, expect, it, vi } from 'vitest';

import type { Cli } from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

import { withArgv } from './helper/argv.mts';

const FIXTURE = new URL('./fixture/', import.meta.url).href;

describe('real Commander integration', () => {
  it('passes the Commander instance to config callbacks before parsing', async () => {
    const seen: string[] = [];
    let configuredName = '';
    const parsed = await withArgv(['node', 'prog', 'echo', 'hi'], () =>
      new Cheetor({ name: 'prog' })
        .config((cli) => {
          configuredName = cli.name() as string;
          return cli;
        })
        .command('echo <value>', 'Echo', (echo) => {
          echo.action((value) => {
            seen.push(value as string);
          });
        })
        .setup(),
    );
    expect(configuredName).toBe('prog');
    expect(seen).toEqual(['hi']);
    expect(parsed).toEqual({ name: 'echo', args: ['hi'], options: {} });
  });

  it('dispatches actions with merged ancestor options and aliases', async () => {
    const calls: unknown[][] = [];
    const parsed = await withArgv(
      ['node', 'prog', 'deploy', 'go', 'api', '--env', 'prod', '--fast'],
      async () =>
        new Cheetor({ name: 'prog' }, FIXTURE)
          .command('deploy', 'Deploy', (deploy) => {
            deploy.option('-e, --env <env>', 'Env', { default: 'dev' });
            deploy.command('rollout <name>', 'Rollout', (rollout) => {
              rollout
                .alias('go')
                .option('-f, --fast', 'Fast')
                .action(async (name, options) => {
                  await Promise.resolve();
                  calls.push([name, options]);
                });
            });
          })
          .setup(),
    );
    expect(calls).toEqual([['api', { fast: true, env: 'prod' }]]);
    expect(parsed).toEqual({
      name: 'rollout',
      args: ['api'],
      options: { fast: true, env: 'prod' },
    });
  });

  it('awaits async actions before setup resolves', async () => {
    const order: string[] = [];
    await withArgv(['node', 'prog', 'slow'], async () => {
      await new Cheetor({ name: 'prog' })
        .command('slow', 'Slow', (slow) => {
          slow.action(async () => {
            await new Promise((resolve) => {
              setTimeout(resolve, 10);
            });
            order.push('action');
          });
        })
        .setup();
      order.push('setup');
    });
    expect(order).toEqual(['action', 'setup']);
  });

  it('prints help for a leaf command without action', async () => {
    let output = '';
    await withArgv(['node', 'prog', 'ping'], async () => {
      const parsed = await new Cheetor({ name: 'prog' })
        .config((cli) =>
          cli.configureOutput({
            writeOut: (text) => {
              output += text;
            },
          }),
        )
        .command('ping', 'Ping the server')
        .setup();
      expect(parsed.name).toBe('ping');
    });
    expect(output).toContain('Ping the server');
    expect(output).toContain('Usage: prog ping [options]');
  });

  it('keeps a leaf command without action silent when setup handles the result', async () => {
    let output = '';
    let result = '';
    await withArgv(['node', 'prog', 'ping'], async () => {
      result = await new Cheetor({ name: 'prog' })
        .config((cli) =>
          cli.configureOutput({
            writeOut: (text) => {
              output += text;
            },
          }),
        )
        .command('ping', 'Ping the server')
        .setup(() => 'handled');
    });
    expect(result).toBe('handled');
    expect(output).toBe('');
  });

  it('parses injected argv via setup options', async () => {
    const calls: unknown[] = [];
    await withArgv(['node', 'prog', 'wrong'], async () => {
      const parsed = await new Cheetor({ name: 'prog' })
        .command('echo <value>', 'Echo', (echo) => {
          echo.action((value) => {
            calls.push(value);
          });
        })
        .setup({ argv: ['node', 'prog', 'echo', 'hi'] });
      expect(parsed).toEqual({ name: 'echo', args: ['hi'], options: {} });
    });
    expect(calls).toEqual(['hi']);
  });

  it('passes injected argv with a setup action', async () => {
    const result = await withArgv(['node', 'prog', 'wrong'], async () =>
      new Cheetor({ name: 'prog' })
        .command('echo <value>', 'Echo')
        .setup((parsed) => `${parsed.name}:${parsed.args[0]}`, {
          argv: ['node', 'prog', 'echo', 'hi'],
        }),
    );
    expect(result).toBe('echo:hi');
  });

  it('rejects a different argv after setup parsed injected argv', async () => {
    const cheetor = new Cheetor({ name: 'prog' }).command(
      'echo <value>',
      'Echo',
      (echo) => {
        echo.action(() => {});
      },
    );
    const parsed = await cheetor.setup({
      argv: ['node', 'prog', 'echo', 'hi'],
    });
    await expect(
      cheetor.setup({ argv: ['node', 'prog', 'echo', 'hi'] }),
    ).resolves.toEqual(parsed);
    expect(() =>
      cheetor.setup({ argv: ['node', 'prog', 'echo', 'bye'] }),
    ).toThrow(
      'cheetor: setup() has already been called; argv cannot be changed after the first setup() call',
    );
  });

  it('snapshots injected argv before parsing starts', async () => {
    const argv = ['node', 'prog', 'echo', 'hi'];
    const cheetor = new Cheetor({ name: 'prog' }).command(
      'echo <value>',
      'Echo',
      (echo) => {
        echo.action(() => {});
      },
    );
    const pending = cheetor.setup({ argv });

    argv[3] = 'bye';

    await expect(pending).resolves.toEqual({
      name: 'echo',
      args: ['hi'],
      options: {},
    });
  });

  it('accepts space-separated and pipe-separated option flags', async () => {
    const calls: unknown[] = [];
    const parsed = await new Cheetor({ name: 'prog' })
      .command('run', 'Run', (run) => {
        run
          .option('-f --force', 'Force')
          .option('-q | --quiet', 'Quiet')
          .action((options) => {
            calls.push(options);
          });
      })
      .setup({ argv: ['node', 'prog', 'run', '--force', '--quiet'] });

    expect(calls).toEqual([{ force: true, quiet: true }]);
    expect(parsed.options).toEqual({ force: true, quiet: true });
  });

  it('normalizes leading whitespace in command names', async () => {
    const builderCalls: unknown[] = [];
    const parsed = await new Cheetor({ name: 'prog' })
      .command('  echo <value>', 'Echo', (echo) => {
        echo.action((value) => {
          builderCalls.push(value);
        });
      })
      .setup({ argv: ['node', 'prog', 'echo', 'hi'] });
    expect(builderCalls).toEqual(['hi']);
    expect(parsed).toEqual({ name: 'echo', args: ['hi'], options: {} });

    const moduleCalls: unknown[] = [];
    const moduleParsed = await new Cheetor({ name: 'prog' })
      .command({
        command: '  mod <value>',
        action: (value: string) => {
          moduleCalls.push(value);
        },
      })
      .setup({ argv: ['node', 'prog', 'mod', 'hi'] });
    expect(moduleCalls).toEqual(['hi']);
    expect(moduleParsed).toEqual({ name: 'mod', args: ['hi'], options: {} });
  });

  it('declares each option only on the command that defines it', async () => {
    let root: Cli | undefined;
    await withArgv(['node', 'prog', 'deploy', 'rollout', 'api'], async () => {
      await new Cheetor({ name: 'prog' })
        .config((cli) => {
          root = cli;
          return cli;
        })
        .command('deploy', 'Deploy', (deploy) => {
          deploy.option('-e, --env <env>', 'Env');
          deploy.command('rollout <name>', 'Rollout', (rollout) => {
            rollout.option('-f, --fast', 'Fast').action(() => {});
          });
        })
        .setup();
    });
    const deploy = root?.commands.find((entry) => entry.name() === 'deploy');
    const rollout = deploy?.commands.find(
      (entry) => entry.name() === 'rollout',
    );
    expect(deploy?.options.map((option) => option.flags)).toEqual([
      '-e, --env <env>',
    ]);
    expect(rollout?.options.map((option) => option.flags)).toEqual([
      '-f, --fast',
    ]);
  });

  it('declares same-named options independently at each level', async () => {
    let root: Cli | undefined;
    await withArgv(['node', 'prog', 'a', 'b'], async () => {
      await new Cheetor({ name: 'prog' })
        .config((cli) => {
          root = cli;
          return cli;
        })
        .command('a', 'Level A', (a) => {
          a.option('-s, --shared <value>', 'From A', { default: 'from-a' });
          a.command('b', 'Level B', (b) => {
            b.option('-s, --shared <value>', 'From B', { default: 'from-b' });
            b.action(() => {});
          });
        })
        .setup();
    });
    const nodeA = root?.commands.find((entry) => entry.name() === 'a');
    const nodeB = nodeA?.commands.find((entry) => entry.name() === 'b');
    const sharedA = nodeA?.options.find((option) =>
      option.flags.includes('--shared'),
    );
    const sharedB = nodeB?.options.find((option) =>
      option.flags.includes('--shared'),
    );
    expect(sharedA?.defaultValue).toBe('from-a');
    expect(sharedB?.description).toBe('From B');
    expect(sharedB?.defaultValue).toBe('from-b');
  });

  it('lists subcommands on stderr for a parent without action', async () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      await withArgv(['node', 'prog', 'deploy'], async () => {
        const parsed = await new Cheetor({ name: 'prog' })
          .command('deploy', 'Deploy', (deploy) => {
            deploy.command('rollout', 'Rollout a service');
          })
          .setup();
        expect(parsed.name).toBe('deploy');
      });
      expect(write).toHaveBeenCalledWith('Available subcommands: rollout\n');
    } finally {
      write.mockRestore();
    }
  });

  it('renders help header and deduplicated footer with real Commander', async () => {
    let output = '';
    let code = '';
    await withArgv(['node', 'prog', 'ping', '-h'], async () => {
      await new Cheetor({
        name: 'prog',
        version: '1.2.3',
        repository: { url: 'git+https://github.com/a/b.git' },
      })
        .config((cli) => {
          cli.exitOverride();
          cli.configureOutput({
            writeOut: (text) => {
              output += text;
            },
          });
          return cli;
        })
        .website('https://github.com/a/b/')
        .command('ping', 'Ping the server')
        .setup()
        .catch((error: { code?: string }) => {
          code = error.code ?? '';
        });
    });
    expect(code).toBe('commander.helpDisplayed');
    expect(output).toContain('prog/1.2.3');
    expect(output).toContain('Repository: https://github.com/a/b');
    expect(output).not.toContain('Website:');
  });

  it('tracks config-added Commander commands in Parsed through preAction', async () => {
    const calls: unknown[][] = [];
    await withArgv(['node', 'prog', 'raw', 'hi', '--flag'], async () => {
      const parsed = await new Cheetor({ name: 'prog' })
        .config((cli) => {
          cli
            .command('raw <value>')
            .option('--flag', 'Flag')
            .action((value: string, options: { flag?: boolean }) => {
              calls.push([value, options]);
            });
          return cli;
        })
        .setup();
      expect(calls).toEqual([['hi', { flag: true }]]);
      expect(parsed).toEqual({
        name: 'raw',
        args: ['hi'],
        options: { flag: true },
      });
    });
  });

  it('routes config-added aliases and merges root options', async () => {
    const calls: unknown[][] = [];
    await withArgv(
      ['node', 'prog', 'r', 'hi', '--flag', '--global', 'g'],
      async () => {
        const parsed = await new Cheetor({ name: 'prog' })
          .config((cli) => {
            cli.option('--global <value>', 'Global');
            cli
              .command('raw <value>')
              .alias('r')
              .option('--flag', 'Flag')
              .action((value: string, _options: unknown, command: Cli) => {
                calls.push([value, command.optsWithGlobals()]);
              });
            return cli;
          })
          .setup();
        expect(calls).toEqual([['hi', { global: 'g', flag: true }]]);
        expect(parsed).toEqual({
          name: 'raw',
          args: ['hi'],
          options: { global: 'g', flag: true },
        });
      },
    );
  });

  it('merges root options into cheetor command Parsed options', async () => {
    const calls: unknown[] = [];
    await withArgv(
      ['node', 'prog', 'run', '--own', 'x', '--global', 'g'],
      async () => {
        const parsed = await new Cheetor({ name: 'prog' })
          .config((cli) => {
            cli.option('--global <value>', 'Global');
            return cli;
          })
          .command('run', 'Run', (run) => {
            run.option('--own <value>', 'Own').action((options) => {
              calls.push(options);
            });
          })
          .setup();
        expect(calls).toEqual([{ own: 'x', global: 'g' }]);
        expect(parsed).toEqual({
          name: 'run',
          args: [],
          options: { own: 'x', global: 'g' },
        });
      },
    );
  });

  it('tracks config-added root action in Parsed', async () => {
    const calls: unknown[][] = [];
    const parsed = await new Cheetor({ name: 'prog' })
      .config((cli) => {
        cli.option('--flag', 'Flag');
        cli.action((options: { flag?: boolean }, command: Cli) => {
          calls.push([command.name(), options, command.optsWithGlobals()]);
        });
        return cli;
      })
      .setup({ argv: ['node', 'prog', '--flag'] });
    expect(calls).toEqual([['prog', { flag: true }, { flag: true }]]);
    expect(parsed).toEqual({
      name: 'prog',
      args: [],
      options: { flag: true },
    });
  });

  it('tracks nested config-added commands with async actions', async () => {
    const order: string[] = [];
    await withArgv(
      ['node', 'prog', 'raw', 'child', 'hi', '--flag'],
      async () => {
        const parsed = await new Cheetor({ name: 'prog' })
          .config((cli) => {
            cli
              .command('raw')
              .command('child <value>')
              .option('--flag', 'Flag')
              .action(async (value: string) => {
                await new Promise((resolve) => {
                  setTimeout(resolve, 10);
                });
                order.push(value);
              });
            return cli;
          })
          .setup();
        order.push('setup');
        expect(parsed).toEqual({
          name: 'child',
          args: ['hi'],
          options: { flag: true },
        });
      },
    );
    expect(order).toEqual(['hi', 'setup']);
  });

  it('rejects config callbacks returning another Commander instance', () => {
    expect(() =>
      new Cheetor({ name: 'prog' }).config((cli) => cli.command('raw')),
    ).toThrow(TypeError);
    expect(() =>
      new Cheetor({ name: 'prog' }).config((cli) => cli.command('raw')),
    ).toThrow(
      'cheetor: config callback must return the same Commander instance',
    );
  });

  it('rejects cheetor commands conflicting with config-added commands', async () => {
    const cases: Array<[(cheetor: Cheetor) => Cheetor, string]> = [
      [
        (cheetor) =>
          cheetor
            .config((cli) => {
              cli.command('raw').action(() => {});
              return cli;
            })
            .command('raw'),
        'duplicate command "raw"',
      ],
      [
        (cheetor) =>
          cheetor
            .config((cli) => {
              cli
                .command('raw')
                .alias('r')
                .action(() => {});
              return cli;
            })
            .command('r'),
        'command "r" conflicts with an alias of "raw"',
      ],
      [
        (cheetor) =>
          cheetor
            .config((cli) => {
              cli.command('raw').action(() => {});
              return cli;
            })
            .command('other', 'Other', (other) => {
              other.alias('raw');
            }),
        'command alias "raw" conflicts with command "raw"',
      ],
      [
        (cheetor) =>
          cheetor
            .config((cli) => {
              cli
                .command('raw')
                .alias('go')
                .action(() => {});
              return cli;
            })
            .command('other', 'Other', (other) => {
              other.alias('go');
            }),
        'duplicate command alias "go"',
      ],
    ];

    for (const [build, message] of cases) {
      await withArgv(['node', 'prog'], async () => {
        const cheetor = build(new Cheetor({ name: 'prog' }));
        await expect(cheetor.setup()).rejects.toThrow(message);
        expect(() => cheetor.command('retry')).not.toThrow();
      });
    }
  });
});
