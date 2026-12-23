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
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));

const pkgData = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  exports: Record<string, string>;
  main: string;
  types: string;
  sideEffects: boolean;
};

const smokeSource = [
  "import { Cheetor } from 'cheetor';",
  '',
  "process.argv = ['node', 'smoke', 'ping', '--text', 'pong'];",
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
  '  .setup();',
  '',
  "console.log(`parsed:${parsed.name}:${parsed.args.join(',')}`);",
  '',
].join('\n');

describe('package entry points', () => {
  it('maps the entry to a typed ESM build for resolvers', () => {
    expect(pkgData.exports['.']).toBe('./dist/index.mjs');
    expect(pkgData.main).toBe('dist/index.mjs');
    expect(pkgData.types).toBe('dist/index.d.mts');
    expect(pkgData.sideEffects).toBe(false);
  });

  it('imports and runs commands from the packed tarball', async () => {
    const work = await mkdtemp(join(tmpdir(), 'cheetor-pack-'));

    try {
      const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
      await execFileAsync(
        process.execPath,
        [tsc, '-p', 'tsconfig.build.json'],
        {
          cwd: root,
        },
      );

      const { stdout } = await execAsync(
        `npm pack --ignore-scripts --json --pack-destination "${work}"`,
        { cwd: root },
      );
      const packed = JSON.parse(stdout) as Array<{ filename: string }>;
      const filename = packed[0]?.filename;

      if (!filename) {
        throw new Error('npm pack returned no filename');
      }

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
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }, 60_000);
});
