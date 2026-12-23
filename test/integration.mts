import { describe, expect, it } from 'vitest';

import { Run, RunFail } from './helper/util.mts';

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
    const { code, stderr } = await RunFail('./test/fixture/fail.mjs');
    expect(code).toBe(0);
    expect(stderr).toMatchSnapshot();
  });

  it('commandSafe skips missing modules but rethrows broken imports', async () => {
    const stdout = await Run('./test/fixture/safe-loaders.mjs');
    expect(stdout).toEqual(['missing:skipped', 'broken:ERR_MODULE_NOT_FOUND']);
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
    const { code, stderr } = await RunFail(
      './test/fixture/subcommand.mjs',
      'deploy',
    );
    expect(code).toBe(0);
    expect(stderr).toMatchSnapshot();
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
    const { code, stderr } = await RunFail(
      './test/fixture/command-action.mjs',
      'nope',
    );
    expect(code).toBe(1);
    expect(stderr).toEqual(["error: unknown command 'nope'"]);
  });

  it('exits with code 1 on an unknown option', async () => {
    const { code, stderr } = await RunFail(
      './test/fixture/command-action.mjs',
      'test',
      '--bogus',
    );
    expect(code).toBe(1);
    expect(stderr).toEqual(["error: unknown option '--bogus'"]);
  });

  it('exits with code 1 on a missing required argument', async () => {
    const { code, stderr } = await RunFail(
      './test/fixture/subcommand.mjs',
      'deploy',
      'rollout',
    );
    expect(code).toBe(1);
    expect(stderr).toEqual(["error: missing required argument 'name'"]);
  });

  it('exits with code 1 and prints help when subcommands are available but missing', async () => {
    const { code, stderr } = await RunFail('./test/fixture/subcommand.mjs');
    expect(code).toBe(1);
    expect(stderr).toEqual(
      expect.arrayContaining([
        'cheetor/<version>',
        'Commands:',
        '  deploy [options]  Deploy things',
      ]),
    );
  });
});
