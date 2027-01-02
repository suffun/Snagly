import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { stat, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

// CRF 22 aims for high visual quality while preserving the original dimensions.
// Audio is copied so compression introduces no additional audio loss.
export async function compressVideo(source, { signal, onProcess = () => {}, onTime = () => {}, localFile = false, bitrate } = {}) {
  signal?.throwIfAborted();
  const originalBytes = (await stat(source)).size;
  const destination = join(dirname(source), `${basename(source, extname(source))}-compressed.mp4`);
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-progress', 'pipe:1',
        ...(localFile ? ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,avi'] : []), '-i', source,
        '-map', '0:v:0', '-map', bitrate ? '0:a:0?' : '0:a?', '-map_metadata', '0',
        '-c:v', 'libx265', ...(bitrate ? ['-b:v', String(bitrate)] : ['-crf','22']), '-preset', 'medium',
        '-x265-params', 'pools=4:frame-threads=2:log-level=error',
        '-tag:v', 'hvc1', ...(bitrate ? ['-c:a','aac','-b:a','128k'] : ['-c:a','copy']), '-movflags', '+faststart', destination,
      ], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
      createInterface({ input: child.stdout }).on('line', line => {
        if (line.startsWith('out_time_us=')) onTime(Number(line.slice(12)) / 1e6);
      });
      onProcess(child);
      let errorOutput = '';
      const abort = () => {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        try {
          if (process.platform === 'win32') child.kill();
          else process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') reject(error);
        }
      };
      const cleanup = () => {
        signal?.removeEventListener('abort', abort);
        onProcess(null);
      };
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => { errorOutput = (errorOutput + chunk).slice(-4000); });
      child.once('error', error => { cleanup(); reject(error); });
      child.once('close', code => {
        cleanup();
        if (signal?.aborted) reject(signal.reason);
        else if (code !== 0) reject(new Error(errorOutput || 'Video compression failed.'));
        else resolve();
      });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    signal?.throwIfAborted();
    const bytes = (await stat(destination)).size;
    if (!bytes) throw new Error('The compressed video was empty.');
    if (bytes >= originalBytes) {
      await rm(destination, { force: true });
      return { source, bytes: originalBytes, originalBytes, compression: 'unchanged' };
    }
    return { source: destination, bytes, originalBytes, compression: 'compressed' };
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
}
