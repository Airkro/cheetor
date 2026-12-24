export function cheetorError(
  message: string,
  ErrorType: ErrorConstructor = TypeError,
  cause?: unknown,
): Error {
  if (cause === undefined) {
    return new ErrorType(`cheetor: ${message}`);
  }

  return new ErrorType(`cheetor: ${message}`, { cause });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function assertObject(
  value: unknown,
  message: string,
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw cheetorError(message);
  }
}

export function assertString(
  value: unknown,
  label: string,
): asserts value is string {
  if (typeof value !== 'string') {
    throw cheetorError(`${label} must be a string`);
  }
}

export function assertOptionalString(
  value: unknown,
  label: string,
): asserts value is string | undefined {
  if (value !== undefined) {
    assertString(value, label);
  }
}

export function assertFunction(value: unknown, label: string): void {
  if (typeof value !== 'function') {
    throw cheetorError(`${label} must be a function`);
  }
}

export function assertOptionalFunction(value: unknown, label: string): void {
  if (value !== undefined) {
    assertFunction(value, label);
  }
}
