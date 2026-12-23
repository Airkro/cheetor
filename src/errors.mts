export function cheetorError(
  message: string,
  ErrorType: ErrorConstructor = TypeError,
): Error {
  return new ErrorType(`cheetor: ${message}`);
}

export function assertString(
  value: unknown,
  label: string,
): asserts value is string {
  if (typeof value !== 'string') {
    throw cheetorError(`${label} must be a string`);
  }
}

export function assertOptionalString(value: unknown, label: string): void {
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
