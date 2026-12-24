import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { cheetorError } from './errors.mts';

function resolve(path: string, root = ''): string {
  if (isAbsolute(path)) {
    return pathToFileURL(path).href;
  }

  if (!path.startsWith('.')) {
    return path;
  }

  return new URL(path, root.endsWith('/') ? root : `${root}/`).href;
}

function isTargetSpecifier(specifier: string, target: string): boolean {
  if (specifier === target) {
    return true;
  }

  if (!target.startsWith('file:')) {
    return false;
  }

  try {
    return specifier === fileURLToPath(target);
  } catch {
    return false;
  }
}

export function isMissingTargetError(error: unknown, target: string): boolean {
  if (
    !(error instanceof Error) ||
    !('code' in error) ||
    error.code !== 'ERR_MODULE_NOT_FOUND'
  ) {
    return false;
  }

  if ('url' in error && typeof error.url === 'string') {
    return error.url === target;
  }

  const match = /Cannot find (?:module|package) '([^']+)'/.exec(error.message);

  return match ? isTargetSpecifier(match[1] as string, target) : false;
}

function isDirectoryRoot(root: string | URL): boolean {
  try {
    const url = new URL(String(root));

    return url.protocol === 'file:' && url.href.endsWith('/');
  } catch {
    return false;
  }
}

export function assertDirectoryRoot(root: string | URL): void {
  if (!isDirectoryRoot(root)) {
    throw cheetorError(
      'root must be a directory URL, e.g. new URL("./", import.meta.url)',
    );
  }
}

function load<T>(specifier: string): Promise<T> {
  return import(/* webpackIgnore: true */ specifier);
}

export async function importFrom<T>(path: string, root = ''): Promise<T> {
  return load<T>(resolve(path, root));
}

export async function importFromSafe<T>(
  path: string,
  root: string,
): Promise<T | false> {
  const specifier = resolve(path, root);

  try {
    return await load<T>(specifier);
  } catch (error) {
    if (isMissingTargetError(error, specifier)) {
      return false;
    }

    throw error;
  }
}
