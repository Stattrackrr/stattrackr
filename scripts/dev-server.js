/**
 * Local dev entry (npm run dev). Not used by builds or production.
 *
 * Uses Turbopack: pages and API routes compile many times faster than with webpack, and
 * turbopackFileSystemCacheForDev in next.config.ts keeps them compiled between restarts.
 *
 * Turbopack once crashed on Windows on the first browser request (EBUSY renaming files under .next),
 * leaving Chrome on ERR_EMPTY_RESPONSE. If it dies like that again, we restart on webpack so
 * localhost stays up. To pick webpack yourself: npm run dev -- --webpack
 */
const { spawn } = require('node:child_process');

const nextBin = require.resolve('next/dist/bin/next');
const userArgs = process.argv.slice(2);
const pickedBundler = userArgs.some((arg) =>
  arg === '--webpack' || arg === '--turbo' || arg === '--turbopack'
);
// Quicker exits are startup problems (port in use, bad config) that webpack would hit too.
const CRASH_AFTER_MS = 5000;
// The known crash hits the first request. A later exit is more likely someone killing the server.
const CRASH_BEFORE_MS = 120000;

let stopping = false;
let child;

function start(extraArgs, onCrash) {
  const startedAt = Date.now();
  child = spawn(process.execPath, [nextBin, 'dev', ...userArgs, ...extraArgs], {
    stdio: 'inherit',
    env: process.env,
  });
  child.on('exit', (code, signal) => {
    const ranFor = Date.now() - startedAt;
    const crashed = code !== 0 && !signal && !stopping;
    if (onCrash && crashed && ranFor > CRASH_AFTER_MS && ranFor < CRASH_BEFORE_MS) {
      onCrash();
      return;
    }
    process.exit(code ?? 1);
  });
}

// Ctrl+C reaches Next directly; let it shut down by itself and don't treat that as a crash.
process.on('SIGINT', () => {
  stopping = true;
});
process.on('SIGTERM', () => {
  stopping = true;
  child.kill('SIGTERM');
});

if (pickedBundler) {
  start([]);
} else {
  start(['--turbopack'], () => {
    console.error('\nTurbopack crashed. Restarting with webpack (slower, but stable)...\n');
    start(['--webpack']);
  });
}
