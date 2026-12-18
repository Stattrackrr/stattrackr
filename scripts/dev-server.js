/**
 * Local dev entry.
 *
 * Next.js 16 uses Turbopack by default. On Windows that crashes the dev server
 * the first time a browser hits localhost (EBUSY renaming files under .next),
 * so Chrome shows ERR_EMPTY_RESPONSE and the process is gone. Webpack does not.
 * Linux and macOS stay on Turbopack.
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const args = ['dev', ...process.argv.slice(2)];
const hasBundlerFlag = args.some((arg) =>
  arg === '--webpack' || arg === '--turbo' || arg === '--turbopack'
);

if (process.platform === 'win32' && !hasBundlerFlag) {
  args.push('--webpack');
}

const nextBin = path.join(__dirname, '..', 'node_modules', 'next', 'dist', 'bin', 'next');
const child = spawn(process.execPath, [nextBin, ...args], {
  stdio: 'inherit',
  env: process.env,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
