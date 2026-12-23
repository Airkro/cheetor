import type { Command } from 'commander';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  Action,
  Bin,
  Cli,
  Module,
  OptionConfig,
  OptionSpec,
  Parsed,
  Pkg,
  SetupOptions,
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expectTypeOf<Action>().toEqualTypeOf<(...args: any[]) => unknown>();
    expectTypeOf<SetupOptions>().toEqualTypeOf<{
      argv?: readonly string[];
    }>();
    expectTypeOf<Module>().toEqualTypeOf<{
      command: string;
      describe?: string;
      options?: readonly OptionSpec[];
      action?: Action;
    }>();
    expectTypeOf<{ describe: string }>().not.toExtend<Module>();
  });

  it('accepts readonly module option lists', () => {
    const optionConfig: OptionConfig = { default: 'basic' };
    const verbose: OptionSpec = ['-v, --verbose', 'Verbose output'];
    const readonlyModule = {
      command: 'build <target>',
      describe: 'Build a target',
      options: [verbose, ['--level <level>', 'Level', optionConfig]] as const,
      action: (target: string, options: { level?: string }) =>
        `${target}:${options.level}`,
    } satisfies Module;

    expectTypeOf(readonlyModule.options).toExtend<readonly OptionSpec[]>();
    expectTypeOf(readonlyModule).toExtend<Module>();
  });

  it('locks fluent setup, config, and registration signatures', () => {
    const pkg: Pkg = { name: 'cli', version: '1.0.0' };
    const cheetor = new Cheetor(pkg);
    const setupOptions: SetupOptions = { argv: ['node', 'cli'] as const };
    const setupChecks = (instance: Cheetor) => ({
      parsed: instance.setup(),
      options: instance.setup(setupOptions),
      text: instance.setup(() => 'ok'),
      textOptions: instance.setup(() => 'ok', setupOptions),
      async: instance.setup(async () => 'ok' as const),
    });
    const fluentChecks = (instance: Cheetor) => [
      instance.config((cli) => cli),
      instance.command('build'),
      instance.command({ command: 'build' }),
      instance.commandFrom('./build.mjs'),
      instance.commandSafe('./build.mjs'),
      instance.commandSmart(() => ({ command: 'build' })),
      instance.commandSmart(async () => ({ command: 'build' })),
      instance.website('https://example.com'),
    ];
    const builderChecks = (builder: SubcommandBuilder) => [
      builder.command('child'),
      builder.option('-f, --fast', 'Fast'),
      builder.action(() => {}),
      builder.action((name: string, options: { fast?: boolean }) => {
        return `${name}:${String(options.fast)}`;
      }),
      builder.alias('go'),
      builder.description('Run'),
    ];

    expectTypeOf(setupChecks).returns.toEqualTypeOf<{
      parsed: Promise<Parsed>;
      options: Promise<Parsed>;
      text: Promise<string>;
      textOptions: Promise<string>;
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
