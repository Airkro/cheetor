import { describe, expect, it } from 'vitest';

import type { Cli } from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

import { withArgv } from './helper/argv.mts';

async function runHelp(
  cheetor: Cheetor,
  args: string[],
  configure?: (cli: Cli) => void,
): Promise<{ output: string; error?: unknown }> {
  let output = '';
  let error: unknown;

  await withArgv(['node', 'test', ...args], async () => {
    await cheetor
      .config((cli) => {
        cli.exitOverride();
        cli.configureOutput({
          writeOut: (text) => {
            output += text;
          },
          writeErr: (text) => {
            output += text;
          },
        });
        configure?.(cli);
        return cli;
      })
      .setup()
      .catch((error_: unknown) => {
        error = error_;
      });
  });

  return { output, error };
}

async function captureHelp(
  cheetor: Cheetor,
  args: string[] = [],
  configure?: (cli: Cli) => void,
): Promise<string> {
  const { output, error } = await runHelp(cheetor, args, configure);

  if (error !== undefined) {
    const { code } = error as { code?: string };

    if (code !== 'commander.helpDisplayed') {
      throw error;
    }
  }

  return output;
}

async function captureConfigHelp(
  args: string[],
  configure: (cli: Cli) => void,
): Promise<string> {
  return captureHelp(new Cheetor({ name: 'test' }), args, configure);
}

function buildWithSubcommand(): Cheetor {
  return new Cheetor({ name: 'test' }).command('sub', 'a sub');
}

function buildWithWebsite(): Cheetor {
  return new Cheetor({
    name: 'test',
    version: '1.2.3',
    homepage: 'https://site.com',
    repository: { url: 'git+https://github.com/a/b.git' },
  }).command('sub', 'a sub');
}

describe('help rendering', () => {
  it('adds the version header before all command help', async () => {
    const rootHelp = await captureHelp(buildWithWebsite(), ['-h']);
    const subHelp = await captureHelp(buildWithWebsite(), ['sub', '-h']);

    expect(rootHelp.startsWith('test/1.2.3\n')).toBe(true);
    expect(subHelp.startsWith('test/1.2.3\n')).toBe(true);
  });

  it('omits the version header when no version', async () => {
    const output = await captureHelp(new Cheetor({ name: 'test' }), ['-h']);
    expect(output.startsWith('Usage:')).toBe(true);
  });

  it('adds website and repository footer to program and commands', async () => {
    const rootHelp = await captureHelp(buildWithWebsite(), ['-h']);
    const subHelp = await captureHelp(buildWithWebsite(), ['sub', '-h']);

    for (const output of [rootHelp, subHelp]) {
      expect(output).toContain('Website: https://site.com');
      expect(output).toContain('Repository: https://github.com/a/b');
    }
  });

  it('omits website when site equals repository', async () => {
    for (const site of ['https://github.com/a/b', 'https://github.com/a/b/']) {
      const output = await captureHelp(
        new Cheetor({
          name: 'test',
          repository: { url: 'git+https://github.com/a/b.git' },
        }).website(site),
        ['-h'],
      );
      expect(output).toContain('Repository: https://github.com/a/b');
      expect(output).not.toContain('Website:');
    }
  });

  it('keeps website when site cannot be parsed as a URL', async () => {
    const output = await captureHelp(
      new Cheetor({
        name: 'test',
        repository: { url: 'git+https://github.com/a/b.git' },
      }).website('not a url'),
      ['-h'],
    );
    expect(output).toContain('Website: not a url');
    expect(output).toContain('Repository: https://github.com/a/b');
  });

  it('shows website without a repository footer', async () => {
    const output = await captureHelp(
      new Cheetor({ name: 'test', homepage: 'https://site.com' }),
      ['-h'],
    );
    expect(output).toContain('Website: https://site.com');
    expect(output).not.toContain('Repository:');
  });

  it('omits both footer entries when site is empty', async () => {
    const output = await captureHelp(
      new Cheetor({ name: 'test', homepage: '' }).website(''),
      ['-h'],
    );
    expect(output).not.toContain('Website:');
    expect(output).not.toContain('Repository:');
  });

  it('applies the help option label to every command', async () => {
    const rootHelp = await captureHelp(buildWithSubcommand(), ['-h']);
    const subHelp = await captureHelp(buildWithSubcommand(), ['sub', '-h']);

    for (const output of [rootHelp, subHelp]) {
      expect(output).toMatch(/-h, --help\s+Display this message/);
    }
  });

  it('preserves a help option configured through config()', async () => {
    const output = await captureHelp(
      new Cheetor({ name: 'test' }).config((cli) =>
        cli.helpOption('-H, --help', 'Custom help'),
      ),
      ['-H'],
    );

    expect(output).toMatch(/-H, --help\s+Custom help/);
    expect(output).not.toMatch(/-h, --help/);
  });

  it('preserves disabled help configured through config()', async () => {
    const { output, error } = await runHelp(
      new Cheetor({ name: 'test' }),
      ['-h'],
      (cli) => cli.helpOption(false),
    );

    expect(error).toMatchObject({ code: 'commander.unknownOption' });
    expect(output).not.toMatch(/-h, --help/);
  });

  it('preserves a custom help option on config-added commands', async () => {
    const output = await captureConfigHelp(['raw', '-H'], (cli) => {
      cli
        .command('raw')
        .description('Raw command')
        .helpOption('-H, --help', 'Raw help')
        .action(() => {});
    });

    expect(output).toMatch(/-H, --help\s+Raw help/);
    expect(output).not.toMatch(/-h, --help/);
  });

  it('applies the help option label to config-added commands', async () => {
    const output = await captureConfigHelp(['raw', '-h'], (cli) => {
      cli
        .command('raw')
        .description('Raw command')
        .action(() => {});
    });

    expect(output).toMatch(/-h, --help\s+Display this message/);
  });
});
