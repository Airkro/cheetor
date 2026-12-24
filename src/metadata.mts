import { assertObject, cheetorError } from './errors.mts';

export type Bin = string | Record<string, string> | undefined;

function assertTrimmedString(value: string, label: string): void {
  const trimmed = value.trim();

  if (!trimmed) {
    throw cheetorError(`${label} must not be empty`);
  }

  if (value !== trimmed) {
    throw cheetorError(`${label} must not have leading or trailing whitespace`);
  }
}

export function assertBin(bin: unknown): asserts bin is Bin {
  if (bin === undefined) {
    return;
  }

  if (typeof bin === 'string') {
    assertTrimmedString(bin, 'package bin');

    return;
  }

  assertObject(bin, 'package bin must be a string or an object');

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

    assertTrimmedString(value, 'package bin values');
  }
}

export function parseBin(bin: Bin, name: string): string | false {
  if (typeof bin === 'string' || !bin) {
    return name;
  }

  const bins = Object.keys(bin);

  return bins.length === 1 ? (bins[0] as string) : false;
}

export function normalizeRepository(repository: string): string {
  const match =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git:\/\/github\.com\/|git@github\.com:|github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      repository.trim().replace(/^git\+/i, ''),
    );

  return match ? `https://github.com/${match[1]}` : '';
}

function normalizeLocation(value: string): string {
  try {
    return new URL(value).href.replace(/\/+$/, '');
  } catch {
    return value.replace(/\/+$/, '');
  }
}

export function isSameLocation(left: string, right: string): boolean {
  return normalizeLocation(left) === normalizeLocation(right);
}
