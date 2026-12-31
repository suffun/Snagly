import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const children = ['server.mjs', 'client-downloader.mjs'].map(file => spawn(process.execPath,
  [...(process.argv.includes('--watch') ? ['--watch'] : []), fileURLToPath(new URL(`./${file}`, import.meta.url))],
  { stdio: 'inherit' },
));
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
}
for (const child of children) {
  child.on('exit', code => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stop();
    }
  });
  child.on('error', error => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
