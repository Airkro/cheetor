import { describe, expect, it, vi } from 'vitest';

import type { Cli } from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

import { withArgv } from './helper/argv.mts';

const FIXTURE = new URL('./fixture/', import.meta.url).href;

describe('real Commander integration', () => {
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
});
