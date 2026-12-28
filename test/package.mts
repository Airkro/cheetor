import { exec, execFile } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

async function runTsc(cwd: string, ...args: string[]): Promise<void> {
  await execFileAsync(process.execPath, [tsc, ...args], { cwd });
}

const pkgData = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  exports: Record<string, string | { types?: string; import?: string }>;
  main: string;
  types: string;
  sideEffects: boolean;
};

const smokeSource = [
  "import { Cheetor } from 'cheetor';",
  '',
  'const parsed = await new Cheetor(',
  "  { name: 'smoke', version: '1.0.0' },",
  "  new URL('./', import.meta.url),",
  ')',
  "  .command('ping', 'Ping', (ping) => {",
  "    ping.option('--text <text>', 'Text').action((options) => {",
  '      console.log(`action:${options.text}`);',
  '    });',
  '  })',
  "  .setup({ argv: ['node', 'smoke', 'ping', '--text', 'pong'] });",
  '',
  "console.log(`parsed:${parsed.name}:${parsed.args.join(',')}`);",
  '',
].join('\n');

const typeSmokeSource = [
  "import { Cheetor } from 'cheetor';",
  'import type {',
  '  Action,',
  '  Cli,',
  '  Module,',
  '  Parsed,',
  '  Pkg,',
  '  SetupOptions,',
  '  SubcommandBuilder,',
  "} from 'cheetor';",
  '',
  "const pkg: Pkg = { name: 'type-smoke' };",
  'const configure = (cli: Cli): Cli => cli;',
  'const action: Action = (value: string, options: { text?: string }) =>',
  '  `${value}:${options.text}`;',
  "const moduleCommand: Module = { command: 'ping <value>', action };",
  'const configureBuilder = (builder: SubcommandBuilder) => {',
  '  builder.action(action);',
  '};',
  "const setupOptions: SetupOptions = { argv: ['node', 'type-smoke', 'ping', 'hi'] };",
  'const parsed: Promise<Parsed> = new Cheetor(pkg)',
  '  .config(configure)',
  '  .command(moduleCommand)',
  "  .command('pong', 'Pong', configureBuilder)",
  '  .setup(setupOptions);',
  'const handled: Promise<string> = new Cheetor(pkg)',
  '  .config(configure)',
  '  .command(moduleCommand)',
  '  .setup((value) => value.name, setupOptions);',
  'void parsed;',
  'void handled;',
  '',
].join('\n');

describe('package entry points', () => {
  it('maps the entry to a typed ESM build for resolvers', () => {
    expect(pkgData.exports['.']).toEqual({
      types: './dist/index.d.mts',
      import: './dist/index.mjs',
    });
    expect(pkgData.main).toBe('dist/index.mjs');
    expect(pkgData.types).toBe('dist/index.d.mts');
    expect(pkgData.sideEffects).toBe(false);
  });

  it('imports and runs commands from the packed tarball', async () => {
    const work = await mkdtemp(join(tmpdir(), 'cheetor-pack-'));

    try {
      await runTsc(root, '-p', 'tsconfig.build.json');

      const { stdout } = await execAsync(
        `pnpm --config.ignore-scripts=true pack --json --pack-destination "${work}"`,
        { cwd: root },
      );
      const packed = JSON.parse(stdout) as {
        filename: string;
        files: Array<{ path: string }>;
      };
      const { filename: packedFilename } = packed;

      if (!packedFilename) {
        throw new Error('pnpm pack returned no filename');
      }

      const filename = basename(packedFilename);

      expect(
        packed.files
          .map((file) => file.path)
          .toSorted((a, b) => a.localeCompare(b)),
      ).toEqual([
        'dist/cheetor.d.mts',
        'dist/cheetor.mjs',
        'dist/command-builder.d.mts',
        'dist/command-builder.mjs',
        'dist/errors.d.mts',
        'dist/errors.mjs',
        'dist/index.d.mts',
        'dist/index.mjs',
        'dist/lib.d.mts',
        'dist/lib.mjs',
        'dist/metadata.d.mts',
        'dist/metadata.mjs',
        'LICENSE',
        'package.json',
        'README.md',
      ]);

      await execFileAsync('tar', ['-xzf', filename, '-C', '.'], {
        cwd: work,
      });

      const packageDir = join(work, 'package');
      const commanderSource = await realpath(
        join(root, 'node_modules', 'commander'),
      );
      await mkdir(join(packageDir, 'node_modules'), { recursive: true });
      await cp(commanderSource, join(packageDir, 'node_modules', 'commander'), {
        recursive: true,
      });

      const smokePath = join(packageDir, 'smoke.mjs');
      await writeFile(smokePath, smokeSource);

      const { stdout: smokeStdout } = await execFileAsync(
        process.execPath,
        [smokePath],
        { cwd: packageDir },
      );

      expect(smokeStdout.trim().split(/\r?\n/)).toEqual([
        'action:pong',
        'parsed:ping:',
      ]);

      const typeSmokePath = join(packageDir, 'smoke.ts');
      const tsconfigPath = join(packageDir, 'tsconfig.json');
      await writeFile(typeSmokePath, typeSmokeSource);
      await writeFile(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: {
            strict: true,
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            target: 'ES2022',
            noEmit: true,
            skipLibCheck: true,
          },
          include: ['smoke.ts'],
        }),
      );
      await runTsc(packageDir, '-p', tsconfigPath);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }, 60_000);
});
