import type { Command } from 'commander';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  Bin,
  Cli,
  Module,
  OptionConfig,
  OptionSpec,
  Parsed,
  Pkg,
  SubcommandBuilder,
} from '../src/index.mts';
import { Cheetor } from '../src/index.mts';

describe('public authoring types', () => {
  it('locks exported type aliases to their documented shapes', () => {
    expectTypeOf<Cli>().toEqualTypeOf<Command>();
    expectTypeOf<Bin>().toEqualTypeOf<
      string | Record<string, string> | undefined
    >();
    expectTypeOf<OptionConfig>().toEqualTypeOf<{ default?: unknown }>();
    expectTypeOf<OptionSpec>().toEqualTypeOf<
      | readonly [name: string, description: string]
      | readonly [name: string, description: string, config: OptionConfig]
    >();
    expectTypeOf<Parsed>().toEqualTypeOf<{
      name: string;
      args: string[];
      options: Record<string, unknown>;
    }>();
    expectTypeOf<Pkg>().toEqualTypeOf<{
      bin?: Bin;
      homepage?: string;
      name?: string;
      repository?: string | { url?: string };
      version?: string;
    }>();
    expectTypeOf<Module>().toEqualTypeOf<{
      command?: string;
      describe?: string;
      options?: readonly OptionSpec[];
      action?: (...args: unknown[]) => unknown;
    }>();
  });

  it('accepts readonly module option lists', () => {
    const optionConfig: OptionConfig = { default: 'basic' };
    const verbose: OptionSpec = ['-v, --verbose', 'Verbose output'];
    const readonlyModule = {
      command: 'build <target>',
      describe: 'Build a target',
      options: [verbose, ['--level <level>', 'Level', optionConfig]] as const,
      action: () => {},
    } satisfies Module;

    expectTypeOf(readonlyModule.options).toExtend<readonly OptionSpec[]>();
    expectTypeOf(readonlyModule).toExtend<Module>();
  });

  it('locks fluent setup, config, and registration signatures', () => {
    const pkg: Pkg = { name: 'cli', version: '1.0.0' };
    const cheetor = new Cheetor(pkg);
    const setupChecks = (instance: Cheetor) => ({
      parsed: instance.setup(),
      text: instance.setup(() => 'ok'),
      async: instance.setup(async () => 'ok' as const),
    });
    const fluentChecks = (instance: Cheetor) => [
      instance.config((cli) => cli),
      instance.command('build'),
      instance.command({ command: 'build' }),
      instance.commandFrom('./build.mjs'),
      instance.commandSafe('./build.mjs'),
      instance.commandSmart(() => ({ command: 'build' })),
      instance.website('https://example.com'),
    ];
    const builderChecks = (builder: SubcommandBuilder) => [
      builder.command('child'),
      builder.option('-f, --fast', 'Fast'),
      builder.action(() => {}),
      builder.alias('go'),
      builder.description('Run'),
    ];

    expectTypeOf(setupChecks).returns.toEqualTypeOf<{
      parsed: Promise<Parsed>;
      text: Promise<string>;
      async: Promise<'ok'>;
    }>();
    expectTypeOf(fluentChecks).returns.toEqualTypeOf<Cheetor[]>();
    expectTypeOf(builderChecks).returns.toEqualTypeOf<SubcommandBuilder[]>();
    expectTypeOf(cheetor.homepage).toEqualTypeOf<string | undefined>();
    expectTypeOf(cheetor.repository).toEqualTypeOf<string>();
    expectTypeOf(cheetor.root).toEqualTypeOf<string | URL>();
    expectTypeOf(cheetor.site).toEqualTypeOf<string | undefined>();
    expectTypeOf(cheetor.version).toEqualTypeOf<string | undefined>();
  });
});
