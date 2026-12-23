import { cheetorError } from './errors.mts';

export type Bin = string | Record<string, string> | undefined;

export function assertBin(bin: unknown): asserts bin is Bin {
  if (bin === undefined) {
    return;
  }

  if (typeof bin === 'string') {
    if (!bin.trim()) {
      throw cheetorError('package bin must not be empty');
    }

    if (bin !== bin.trim()) {
      throw cheetorError(
        'package bin must not have leading or trailing whitespace',
      );
    }

    return;
  }

  if (bin === null || typeof bin !== 'object' || Array.isArray(bin)) {
    throw cheetorError('package bin must be a string or an object');
  }

  const entries = Object.entries(bin);

  if (entries.length === 0) {
    throw cheetorError('package bin must define at least one executable');
  }

  for (const [name, value] of entries) {
    if (!name.trim()) {
      throw cheetorError('package bin names must not be empty');
    }

    if (/\s/.test(name)) {
      throw cheetorError('package bin names must not contain whitespace');
    }

    if (typeof value !== 'string') {
      throw cheetorError('package bin values must be strings');
    }

    if (!value.trim()) {
      throw cheetorError('package bin values must not be empty');
    }

    if (value !== value.trim()) {
      throw cheetorError(
        'package bin values must not have leading or trailing whitespace',
      );
    }
  }
}

export function parseBin(bin: Bin, name: string): string | false {
  if (typeof bin === 'string' || !bin) {
    return name;
  }

  const bins = Object.keys(bin);

  if (bins.length !== 1) {
    return false;
  }

  return bins[0] as string;
}

export function repositoryText(repository: string): string {
  return repository.replace(/^git\+/, '').replace(/\.git$/, '');
}

export function normalizeRepository(repository: string): string {
  const match =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git:\/\/github\.com\/|git@github\.com:|github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      repository.trim().replace(/^git\+/i, ''),
    );

  return match ? `https://github.com/${match[1]}` : '';
}

export function normalizeLocation(value: string): string {
  try {
    return new URL(value).href.replace(/\/+$/, '');
  } catch {
    return value.replace(/\/+$/, '');
  }
}

export function isSameLocation(left: string, right: string): boolean {
  return normalizeLocation(left) === normalizeLocation(right);
}
