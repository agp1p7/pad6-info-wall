import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default {
  worker: {
    name: 'pad6-market',
    compatibilityDate: '2026-12-01',
    entrypoint,
    workersDev: true,
    assets: {
      runWorkerFirst: true
    }
  }
};
