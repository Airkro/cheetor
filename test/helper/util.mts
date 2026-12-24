import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version: string };

export type RunResult = {
  code: number;
  stdout: string[];
  stderr: string[];
};

function maskVersion(text: string): string {
  return text.replaceAll(`/${version}`, '/<version>');
}

function toLines(text: string): string[] {
  return maskVersion(text)
    .trim()
    .split(/\r\n|\n/);
}

function toStderrLines(text: string): string[] {
  const lines = toLines(text);

  return lines[0] ? lines : [];
}

function toResult(code: number, stdout: string, stderr: string): RunResult {
  return {
    code,
    stdout: toLines(stdout),
    stderr: toStderrLines(stderr),
  };
}

async function execute(...args: string[]): Promise<RunResult> {
  try {
    const { stdout, stderr } = await exec(process.execPath, args);

    return toResult(0, stdout, stderr);
  } catch (error) {
    const failure = error as {
      code?: number;
      message: string;
      stdout?: string;
      stderr?: string;
    };

    return toResult(
      typeof failure.code === 'number' ? failure.code : 1,
      failure.stdout ?? '',
      failure.stderr || failure.message,
    );
  }
}

export async function Run(...args: string[]): Promise<string[]> {
  const { code, stdout, stderr } = await execute(...args);

  if (code !== 0 || stderr.length > 0) {
    throw new Error(stderr.length > 0 ? stderr.join('\n') : `exit ${code}`);
  }

  return stdout;
}

export function RunFail(...args: string[]): Promise<RunResult> {
  return execute(...args);
}
