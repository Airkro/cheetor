import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version: string };

function maskVersion(text: string): string {
  return text.replaceAll(`/${version}`, '/<version>');
}

class RunError extends Error {
  info: string[];

  code: number | undefined;

  constructor(
    error: { message: string; code?: number },
    options: ErrorOptions,
  ) {
    const message = maskVersion(error.message);

    super(message, options);
    this.name = 'RunError';
    this.code = error.code;
    this.info = message.trim().split(/\r\n|\n/);
  }
}

export function Run(...args: string[]): Promise<string[]> {
  return exec('node', args)
    .then(({ stdout, stderr }) => {
      if (stderr) {
        throw new Error(stderr);
      }

      return maskVersion(stdout)
        .trim()
        .split(/\r\n|\n/);
    })
    .catch((error: { message: string; code?: number; stderr?: string }) => {
      throw new RunError(
        {
          message: error.stderr || error.message,
          code: error.code,
        },
        { cause: error },
      );
    });
}
