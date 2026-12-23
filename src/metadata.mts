export type Bin = string | Record<string, string> | undefined;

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
