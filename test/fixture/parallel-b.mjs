import { timings } from './parallel-timing.mjs';

const startedAt = Date.now();

// eslint-disable-next-line unicorn/no-top-level-side-effects
await new Promise((resolve) => {
  setTimeout(resolve, 5);
});

timings.beta = { startedAt, finishedAt: Date.now() };
export const command = 'beta';
export const describe = 'Second command';
