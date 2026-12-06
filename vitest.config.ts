import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // A temp folder of the run's own, removed when it ends (see the file).
    globalSetup: ['./scripts/vitest-temp.ts'],
    setupFiles: ['./scripts/vitest-host-client.ts'],
    // Half the cores: agents run several checks at once on one machine, and a run that takes
    // every core starves the others until their tests pass 5 seconds (16 cores, three runs).
    maxWorkers: '50%',
    // The image's run (engines required) shares its runner's few cores with FFmpeg, MLT, whisper
    // and the music engine, which take every core. Plain tests' own CPU work (a fresh client
    // compiling the tools' output validators, a probe) then passes 5 s beside them: seen twice on
    // main, a different test each time, and reproduced with every core busy. There the limit is
    // not a speed check; 5 s stays everywhere else, so a slow test still shows up.
    testTimeout: process.env.CUTTINGFLOOR_REQUIRE_ENGINES === '1' ? 30_000 : 5_000,
  },
});
