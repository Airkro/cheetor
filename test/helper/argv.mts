export async function withArgv<T>(
  argv: string[],
  run: () => Promise<T>,
): Promise<T> {
  const original = process.argv;
  process.argv = argv;

  try {
    return await run();
  } finally {
    process.argv = original;
  }
}
