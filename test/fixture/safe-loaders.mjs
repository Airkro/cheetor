import pkg from '../../package.json' with { type: 'json' };

import { Cheetor } from '../../src/index.mts';

const root = new URL('./', import.meta.url);

await new Cheetor(pkg, root).commandSafe('./__missing__.mjs').setup(() => {});
console.log('missing:skipped');

try {
  await new Cheetor(pkg, root)
    .commandSafe('./broken-import.mjs')
    .setup(() => {});
  console.log('broken:skipped');
} catch (error) {
  console.log(`broken:${error.cause?.code}`);
}
