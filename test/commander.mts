import { describe, expect, it, vi } from 'vitest';

import { Cheetor } from '../src/index.mts';

const FIXTURE = new URL('./fixture/', import.meta.url).href;

async function withArgv<T>(argv: string[], run: () => Promise<T>): Promise<T> {
  const original = process.argv;
  process.argv = argv;

  try {
    return await run();
  } finally {
    process.argv = original;
  }
}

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
