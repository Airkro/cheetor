import pkg from '../../package.json' with { type: 'json' };

import { Cheetor } from '../../src/index.mts';

new Cheetor(pkg, new URL('./', import.meta.url))
  .command('deploy', 'Deploy things', (deploy) => {
    deploy.option('-e, --env <env>', 'Target environment');

    deploy.command('rollout <name>', 'Rollout a service', (rollout) => {
      rollout
        .alias('go')
        .option('-f, --fast', 'Fast rollout')
        .action((name, options) => {
          console.log(`env=${options.env} name=${name} fast=${options.fast}`);
        });
    });
  })
  .setup();
