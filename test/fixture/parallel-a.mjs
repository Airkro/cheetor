const startedAt = Date.now();

// eslint-disable-next-line unicorn/no-top-level-side-effects
await new Promise((resolve) => {
  setTimeout(resolve, 30);
});

export const timing = { startedAt, finishedAt: Date.now() };
export const command = 'alpha';
export const describe = 'First command';
