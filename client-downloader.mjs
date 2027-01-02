import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, rm, stat, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { compressVideo } from './compress-video.mjs';
const execFileAsync = promisify(execFile);

const PORT = Number(process.env.CLIENT_PORT || 3001);
const HOST = '127.0.0.1';
const SITE_PORT = Number(process.env.PORT || 3000);
const allowedOrigins = new Set([
  `http://127.0.0.1:${SITE_PORT}`,
  `http://localhost:${SITE_PORT}`,
  'https://snagly.snowfm.workers.dev',
  ...(process.env.WEB_ORIGIN ? [new URL(process.env.WEB_ORIGIN).origin] : []),
]);
const downloadDirectory = resolve(process.env.VIDEO_DOWNLOAD_DIR || join(homedir(), 'Downloads'));
const YT_DLP = process.env.YT_DLP_PATH || 'yt-dlp';
let diagnostics;
function checkTools() {
  if (!diagnostics) {
    const tools = [
      ['yt-dlp', YT_DLP, '--version'],
      ['ffmpeg', process.env.FFMPEG_PATH || 'ffmpeg', '-version'],
      ['ffprobe', process.env.FFPROBE_PATH || 'ffprobe', '-version'],
    ];
    diagnostics = Promise.all(tools.map(async ([name, file, flag]) => {
      try {
        await execFileAsync(file, [flag], {timeout:4000, windowsHide:true});
      } catch { return name; }
    })).then(names => names.filter(Boolean));
    setTimeout(() => { diagnostics = null; }, 5000).unref();
  }
  return diagnostics;
}
const MAX_JOBS = 3;
const VIEW_LIFETIME = 15 * 60_000;
const METADATA_LIFETIME = 5 * 60_000;
const MAX_VIEWS = 100;
const MAX_METADATA_BYTES = 24 * 1024 * 1024;
const QUALITY_TARGETS = [360, 480, 720, 1080];
const MP3_BITRATE = 192;
const GIF_SECONDS = 15;
const fileTypes = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.mp3': 'audio/mpeg',
};
const jobs = new Map();
const views = new Map();
const cacheDirectory = await mkdtemp(join(tmpdir(), 'video-downloader-cache-'));

class DownloadError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function normalizeUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) {
    throw new DownloadError('Paste a valid video link.');
  }

  let url;
  try {
    const trimmed = value.trim();
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new DownloadError('Paste a valid video link.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new DownloadError('Paste a valid video link.');
  }

  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.|old\.)/, '');
  const path = url.pathname;
  const invalid = () => new DownloadError('Paste a link to a video on YouTube, X, Reddit, or Pinterest.');

  if (host === 'youtube.com' || host === 'youtu.be') {
    const id = host === 'youtu.be' ? path.split('/')[1] : path === '/watch' ? url.searchParams.get('v') : path.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id)) throw invalid();
    return `https://www.youtube.com/watch?v=${id}`;
  }

  if (host === 'x.com' || host === 'twitter.com') {
    const match = path.match(/^\/(?:[^/]+|i\/web)\/status\/(\d+)(?:\/.*)?$/);
    if (!match) throw invalid();
    return `https://x.com${path.split('/status/')[0]}/status/${match[1]}`;
  }

  const redditPost = host === 'reddit.com' && /^\/(?:r\/[^/]+\/)?(?:comments|s)\/[a-z\d]+(?:\/.*)?$/i.test(path);
  const redditShort = ['redd.it', 'v.redd.it'].includes(host) && /^\/[a-z\d]+\/?$/i.test(path);
  const pinterestPost = /^pinterest\.(?:com|co\.uk|ca|de|fr|es|it|jp|co\.kr|com\.au|com\.mx|com\.br|co\.in)$/.test(host) && /^\/pin\/[\w-]+\/?$/i.test(path);
  const pinterestShort = host === 'pin.it' && /^\/[\w-]+\/?$/.test(path);
  if (!redditPost && !redditShort && !pinterestPost && !pinterestShort) throw invalid();

  url.protocol = 'https:';
  url.hash = '';
  url.search = '';
  return url.href;
}

async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new DownloadError('Send a video link as JSON.', 415);
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > 8192) throw new DownloadError('The link is too long.', 413);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new DownloadError('Paste a valid video link.');
  }
}

function json(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function killProcess(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') child.kill();
    else process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') console.error('Could not stop downloader:', error.message);
  }
}

function explainFailure(output) {
  if (/ffmpeg|ffprobe/i.test(output)) {
    return new DownloadError('The video needs FFmpeg. Install it on your device and try again.', 503);
  }
  if (/sign in|log in|login|private|age.restrict|members.only|not a bot|cookies/i.test(output)) {
    return new DownloadError('This video requires sign-in or cannot be accessed publicly.', 422);
  }
  if (/unsupported url|no video|no formats|no downloadable|not available|unavailable|not found|requested format/i.test(output)) {
    return new DownloadError('No downloadable video was found at this link.', 422);
  }
  return new DownloadError('Could not download this video. Check the link or try again later.', 422);
}

const commonArgs = [
  '--ignore-config', '--cache-dir', cacheDirectory, '--no-playlist', '--playlist-items', '1',
  '--no-progress', '--no-mtime', '--restrict-filenames', '--socket-timeout', '25',
  '--retries', '2', '--fragment-retries', '2', '--js-runtimes', 'node',
  '--match-filter', '!is_live & !is_upcoming',
];

function runYtDlp(job, url, signal, args, timeoutMs, outputLimit, metadata) {
  return new Promise((resolve, reject) => {
    const source = metadata ? ['--load-info-json', '-'] : ['--', url];
    const child = spawn(YT_DLP, [...commonArgs, ...args, ...source], {
      stdio: [metadata ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    job.child = child;
    let output = '';
    let stdout = '';
    let stoppedBy;

    const stop = (error) => {
      stoppedBy ||= error;
      killProcess(child);
    };
    const abort = () => stop(new DownloadError('Download canceled.', 499));
    const timeout = timeoutMs ? setTimeout(() => stop(new DownloadError('This request took too long. Try again.', 504)), timeoutMs) : undefined;

    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      job.child = null;
    };

    child.stderr.setEncoding('utf8');
    function progressLine(line) {
      if (line.startsWith('snagly:')) {
        const [, received, total, estimate, eta, track, speed] = line.split(':');
        const fraction = Number(received) / (Number(total) || Number(estimate));
        job.progress = { stage: 'Downloading ' + (track || 'media'), fraction, eta: Number(eta), speed:Number(speed) };
        return true;
      }
      return false;
    }
    createInterface({ input: child.stderr }).on('line', line => {
      if (!progressLine(line)) output = (output + line + '\n').slice(-12000);
    });
    child.stdout.setEncoding('utf8');
    function collect(chunk) {
      if (stdout.length + chunk.length > outputLimit) {
        stop(new DownloadError('The video returned too much information.', 422));
        return;
      }
      stdout += chunk;
    }
    if (job.token) {
      createInterface({ input: child.stdout }).on('line', line => {
        if (!progressLine(line)) collect(line + '\n');
      });
    } else child.stdout.on('data', collect);
    if (metadata) {
      // yt-dlp may close stdin if the process ends before consuming the whole JSON.
      child.stdin.on('error', () => {});
      child.stdin.end(metadata);
    }
    child.once('error', error => {
      cleanup();
      reject(error.code === 'ENOENT' ? new DownloadError('yt-dlp is missing. Install it on your device and try again.', 503) : error);
    });
    child.once('close', code => {
      cleanup();
      if (stoppedBy) reject(stoppedBy);
      else if (code !== 0) reject(explainFailure(output));
      else resolve({ stdout, output });
    });

    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

function runDownloader(job, url, signal, option, metadata, sample) {
  const selector = option?.selector || 'bv[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv[height<=1080]+ba/b[height<=1080]/b[vcodec!=none]';
  const args = [
    '--concurrent-fragments', '4', '-f', selector,
    '--paths', job.directory, '-o', `%(title).120B-%(id)s${option?.kind === 'video' ? `-${option.label}` : ''}.%(ext)s`,
    '--no-simulate', '--print', 'after_move:filepath',
  ];
  if (option?.kind === 'audio') {
    args.push('--extract-audio', '--audio-format', 'mp3', '--audio-quality', `${MP3_BITRATE}K`);
  } else if (option?.kind !== 'gif') {
    args.push('--merge-output-format', option?.extension || 'mp4/mkv');
  }
  if (job.token) args.push('--progress', '--newline', '--progress-template',
    'download:snagly:%(progress.downloaded_bytes)s:%(progress.total_bytes)s:%(progress.total_bytes_estimate)s:%(progress.eta)s:%(info.ext)s:%(progress.speed)s');
  if (sample) args.push('--download-sections', `*${sample.start}-${sample.end}`);
  return runYtDlp(job, url, signal, args, sample ? 90000 : 0, 65536, metadata);
}

async function estimateCompression(req, res) {
  const data = await readJson(req);
  pruneViews();
  const view = views.get(data?.viewId);
  if (!view) throw new DownloadError('These formats have expired. Select View again.', 410);
  const option = view.options.find(item => item.id === data.optionId && item.kind === 'video');
  if (!option) throw new DownloadError('Choose a video format to estimate.');
  if (option.estimate) return json(res, 200, option.estimate);
  const duration = view.response.duration;
  if (!(duration > 0)) throw new DownloadError('An estimate needs a known video duration.', 422);
  if (jobs.size >= MAX_JOBS) throw new DownloadError('The local downloader is busy. Try again shortly.', 503);
  const job = { id: randomUUID() };
  jobs.set(job.id, job);
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    job.directory = await mkdtemp(join(tmpdir(), 'video-estimate-'));
    const start = Math.max(0, duration / 2 - 4);
    const { stdout, output } = await runDownloader(job, view.url, controller.signal, option, view.metadata,
      { start, end: Math.min(duration, start + 8) });
    const name = basename(stdout.trim().split('\n').at(-1));
    if (!name || !fileTypes[extname(name)]) throw explainFailure(output);
    const source = join(job.directory, name);
    const probe = await execFileAsync(process.env.FFPROBE_PATH || 'ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', source,
    ], { signal: controller.signal, timeout: 10000 });
    const sampleDuration = Number(JSON.parse(probe.stdout).format?.duration);
    if (!(sampleDuration > 0)) throw new DownloadError('Could not measure this video sample.', 422);
    const compressed = await compressVideo(source, {
      signal: controller.signal, onProcess: child => { job.child = child; },
    });
    const projected = Math.round(compressed.bytes / sampleDuration * duration);
    const bytes = option.bytes ? Math.min(option.bytes, projected) : projected;
    option.estimate = { bytes, originalBytes: option.bytes, sampledSeconds: sampleDuration };
    json(res, 200, option.estimate);
  } catch (error) {
    if (controller.signal.aborted) throw new DownloadError('Size estimation was canceled or took too long.', 504);
    throw error;
  } finally {
    clearTimeout(timeout);
    res.off('close', abort);
    await removeJob(job);
  }
}

function estimatedBytes(format, duration) {
  const size = format.filesize || format.filesize_approx || duration * (format.tbr || format.abr) * 125;
  return Number.isFinite(size) && size > 0 ? Math.round(size) : null;
}

function makeOptions(info) {
  const duration = info.duration;
  const formats = (info.formats?.length ? info.formats : [info]).filter(format =>
    typeof format.format_id === 'string' && /^[\w][\w.:-]*$/.test(format.format_id) && !format.has_drm
  ).reverse();
  const audioOnly = formats.filter(format => format.vcodec === 'none' && format.acodec !== 'none');
  const mp4Audio = audioOnly.find(format => format.ext === 'm4a' && /^mp4a/.test(format.acodec) && format.abr <= 192)
    || audioOnly.find(format => format.ext === 'm4a');
  const groups = new Map();

  for (const video of formats) {
    if (video.vcodec === 'none' || !fileTypes[`.${video.ext}`]?.startsWith('video/')) continue;
    const quality = Math.min(video.width || Infinity, video.height || Infinity);
    const resolution = Number.isFinite(quality) ? quality : 0;
    const audio = video.acodec === 'none' ? (video.ext === 'mp4' ? mp4Audio : audioOnly.find(format => format.ext === video.ext)) || audioOnly[0] : null;
    const extension = audio && video.ext !== audio.ext && !(video.ext === 'mp4' && audio.ext === 'm4a') ? 'mkv' : video.ext;
    const videoSize = estimatedBytes(video, duration);
    const audioSize = audio ? estimatedBytes(audio, duration) : 0;
    const bytes = videoSize !== null && audioSize !== null ? videoSize + audioSize : null;
    const option = {
      id: `video-${resolution}`, kind: 'video', extension,
      label: resolution ? `${resolution}p` : 'Original', bytes,
      selector: audio ? `${video.format_id}+${audio.format_id}` : video.format_id,
    };
    // Prefer MP4, audio and direct transfers. Use yt-dlp's quality ranking for ties.
    const score = (extension === 'mp4' ? 8 : 0) + (video.acodec !== 'none' || audio ? 16 : 0)
      + (video.protocol === 'https' ? 4 : 0) + (!audio ? 1 : 0);
    const previous = groups.get(resolution);
    if (!previous || score > previous.score) groups.set(resolution, { option, score });
  }

  const resolutions = [...groups.keys()].sort((a, b) => b - a);
  const eligible = resolutions.filter(resolution => resolution > 0 && resolution <= 1080);
  const available = eligible.length ? eligible : resolutions;
  const selected = new Set(QUALITY_TARGETS.map(target => available.find(resolution => resolution <= target)).filter(resolution => resolution !== undefined));
  for (const resolution of available) {
    if (selected.size >= 4) break;
    selected.add(resolution);
  }
  const options = [...selected].sort((a, b) => b - a).map(resolution => groups.get(resolution).option);

  const audio = audioOnly.find(format => format.abr >= 128 && format.abr <= 220 && (!format.audio_channels || format.audio_channels <= 2))
    || audioOnly[0] || formats.find(format => format.vcodec !== 'none' && format.acodec && format.acodec !== 'none');
  if (audio) {
    const bytes = duration > 0 ? Math.round(duration * MP3_BITRATE * 125) : null;
    options.push({ id: 'mp3', kind: 'audio', extension: 'mp3', label: 'MP3', bytes, selector: audio.format_id });
  }
  const clip = options.find(item => item.kind === 'video' && Number.parseInt(item.label) <= 480)
    || options.filter(item => item.kind === 'video').at(-1);
  if (clip) {
    options.push({
      id: 'gif', kind: 'gif', extension: 'gif', label: 'GIF', bytes: null,
      selector: clip.selector.split('+')[0], limit: GIF_SECONDS,
    });
  }
  return options;
}

async function encodeGif(source, signal, length, {fps=15, width=480, speed=1}={}) {
  if (![8,12,15,20].includes(fps) || ![240,360,480,640].includes(width) || ![.5,1,2].includes(speed))
    throw new DownloadError('Invalid GIF settings.');
  const target = source.slice(0, -extname(source).length) + '.gif';
  // Per-frame palettes avoid buffering the entire clip in memory.
  const filter = `trim=duration=${length},setpts=(PTS-STARTPTS)/${speed},fps=${fps},scale='min(${width},iw)':'min(${width},ih)':force_original_aspect_ratio=decrease:flags=lanczos,` +
    'split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1:dither=bayer';
  try {
    await execFileAsync(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-nostdin', '-v', 'error', '-i', source, '-an', '-t', String(length/speed),
      '-filter_complex', filter, '-loop', '0', target,
    ], { signal, timeout: 90000 });
    const { size } = await stat(target);
    if (size < 32) throw new Error('Empty GIF');
    return { source: target, bytes: size };
  } catch (error) {
    if (signal.aborted) throw new DownloadError('Download canceled.', 499);
    if (error.code === 'ENOENT') throw new DownloadError('Install FFmpeg on your device to save GIFs.', 503);
    throw new DownloadError('Could not create this GIF. Try an earlier start time or another clip.', 422);
  }
}

function pruneViews() {
  const now = Date.now();
  let bytes = 0;
  for (const [id, view] of views) {
    if (view.expires <= now) {
      views.delete(id);
      continue;
    }
    if (view.metadataExpires <= now) view.metadata = null;
    bytes += view.metadata?.length || 0;
  }
  for (const view of views.values()) {
    if (bytes <= MAX_METADATA_BYTES) break;
    if (!view.metadata) continue;
    bytes -= view.metadata.length;
    view.metadata = null;
  }
  while (views.size > MAX_VIEWS) views.delete(views.keys().next().value);
}

function saveView(url, info, options) {
  const id = randomUUID();
  const now = Date.now();
  const response = {
    viewId: id, title: info.title || 'Video', duration: info.duration || null,
    thumbnail: /^https:\/\/(?:[\w-]+\.)*(?:ytimg\.com|twimg\.com|redd\.it|pinimg\.com)\//i.test(info.thumbnail) ? info.thumbnail : null,
    options: options.map(({ selector, ...option }) => option),
  };
  views.set(id, {
    url, options, response, expires: now + VIEW_LIFETIME,
    metadata: Buffer.from(JSON.stringify(info)), metadataExpires: now + METADATA_LIFETIME,
  });
  pruneViews();
  return response;
}

async function inspectVideo(req, res) {
  const data = await readJson(req);
  const url = normalizeUrl(data?.url);
  pruneViews();
  for (const [id, view] of views) {
    if (view.url !== url || !view.metadata) continue;
    // Keep recently accessed metadata when the bounded cache needs to evict entries.
    views.delete(id);
    views.set(id, view);
    json(res, 200, view.response);
    return;
  }
  if (jobs.size >= MAX_JOBS) throw new DownloadError('The server is busy. Try again in a moment.', 503);
  const job = { id: randomUUID() };
  jobs.set(job.id, job);
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  try {
    const { stdout, output } = await runYtDlp(job, url, controller.signal,
      ['--skip-download', '--dump-single-json'], 60000, 12 * 1024 * 1024);
    if (!stdout.trim()) throw explainFailure(output);
    let info = JSON.parse(stdout);
    if (Array.isArray(info.entries)) info = info.entries.find(Boolean);
    if (!info || info.is_live || info.live_status === 'is_upcoming') {
      throw new DownloadError('Live or upcoming videos cannot be downloaded.', 422);
    }
    const options = makeOptions(info);
    if (!options.length) throw new DownloadError('No downloadable formats were found for this video.', 422);
    json(res, 200, saveView(url, info, options));
  } finally {
    res.off('close', abort);
    await removeJob(job);
  }
}

async function removeJob(job) {
  if (job.child) killProcess(job.child);
  try {
    if (job.directory) await rm(job.directory, { recursive: true, force: true });
  } catch (error) {
    console.error('Could not remove temporary files:', error.message);
  } finally {
    jobs.delete(job.id);
  }
}

function renamed(original, custom) {
  const stem = String(custom || '').replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0,60);
  return stem ? stem + extname(original) : original;
}
async function saveLocalFile(source, name) {
  await mkdir(downloadDirectory, { recursive: true });
  const extension = extname(name);
  const stem = basename(name, extension);
  // A hard link moves the completed file into Downloads without copying its bytes.
  // On filesystems that cannot link across the two directories, copy exclusively instead.
  for (let index = 0; index < 1000; index += 1) {
    const fileName = `${stem}${index ? ` (${index})` : ''}${extension}`;
    const destination = join(downloadDirectory, fileName);
    try {
      try {
        await link(source, destination);
      } catch (error) {
        if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
        await copyFile(source, destination, constants.COPYFILE_EXCL);
      }
      return fileName;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new DownloadError('Too many files have the same name in your Downloads folder.', 409);
}

async function previewClip(req, res) {
  const {viewId, start = 0} = await readJson(req);
  pruneViews();
  const view = views.get(viewId);
  const clip = view?.options.find(item => item.kind === 'gif');
  if (!clip || !Number.isSafeInteger(start) || start < 0 || start > 86400) throw new DownloadError('Preview unavailable.');
  if (jobs.size >= MAX_JOBS) throw new DownloadError('Try previewing again shortly.', 503);
  const job = { id:randomUUID() };
  jobs.set(job.id, job);
  const controller = new AbortController();
  const {signal} = controller;
  res.once('close', () => controller.abort());
  try {
    job.directory = await mkdtemp(join(tmpdir(), 'snagly-clip-'));
    const video = view.options.find(o => o.kind === 'video' && o.selector.split('+')[0] === clip.selector);
    const {stdout} = await runDownloader(job, view.url, signal, video || clip, view.metadata,
      {start, end:Math.min(start + GIF_SECONDS, view.response.duration || Infinity)});
    const name = basename(stdout.trim().split('\n').at(-1));
    if (!fileTypes[extname(name)]) throw new Error();
    const dest = join(job.directory, 'preview.mp4');
    await execFileAsync(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-nostdin','-v','error','-i',join(job.directory,name),'-t','15','-vf',
      'scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2',
      '-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-c:a','aac','-fs','12M',dest,
    ], {signal,timeout:45000});
    const bytes = await readFile(dest);
    res.writeHead(200, {'Content-Type':'video/mp4','Content-Length':bytes.length});
    res.end(bytes);
  } catch {
    throw new DownloadError('Could not load this clip. Downloads are still available.', 422);
  } finally { await removeJob(job); }
}

function targetRate(target, duration) {
  if (!target) return;
  const rate = Math.floor(target * 8388608 * .97 / duration - 128000);
  if (!Number.isFinite(rate) || rate < 64000 || rate > 200000000) throw new DownloadError('Choose a different target size.');
  return rate;
}

function trackEncoding(job, duration) {
  const started = Date.now();
  job.progress = { stage: 'Compressing' };
  return seconds => {
    if (!(duration > 0 && seconds > 0)) return;
    const fraction = seconds / duration;
    job.progress = { stage: 'Compressing', fraction, eta: (Date.now() - started) / 1000 * (1 / fraction - 1) };
  };
}

async function compressLocal(req, res) {
  const length = Number(req.headers['content-length']);
  if (!length || length > 8 * 1024 ** 3 || req.headers['content-type'] !== 'application/octet-stream') {
    throw new DownloadError('Choose a video up to 8 GB.');
  }
  if (jobs.size >= MAX_JOBS) throw new DownloadError('The local downloader is busy.', 503);
  const job = { id: randomUUID(), token: req.headers['x-job'], progress: { stage: 'Reading file' } };
  jobs.set(job.id, job);
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    job.directory = await mkdtemp(join(tmpdir(), 'snagly-local-'));
    const source = join(job.directory, 'video');
    await pipeline(req, createWriteStream(source), { signal: controller.signal });
    const saved = await compressVideo(source, {
      signal: controller.signal, localFile: true,
      bitrate: targetRate(Number(req.headers['x-target']), Number(req.headers['x-duration'])),
      onTime: trackEncoding(job, Number(req.headers['x-duration'])),
      onProcess: child => { job.child = child; },
    });
    const fileName = saved.compression === 'compressed' ? await saveLocalFile(saved.source, renamed('Snagly-compressed.mp4',decodeURIComponent(req.headers['x-name'] || ''))) : null;
    json(res, 200, { fileName, folder: basename(downloadDirectory), bytes: saved.bytes, originalBytes: length, compression: saved.compression });
  } catch {
    throw new DownloadError('Compression failed. Check FFmpeg, disk space and file compatibility.', 422);
  } finally {
    await removeJob(job);
  }
}

async function prepareDownload(req, res) {
  const data = await readJson(req);
  if (data?.compress !== undefined && typeof data.compress !== 'boolean') {
    throw new DownloadError('Choose a valid compression option.');
  }
  let url;
  let option;
  let metadata;
  let section;
  let duration;
  let gifLength;
  if (data?.viewId !== undefined || data?.optionId !== undefined) {
    pruneViews();
    const view = views.get(data?.viewId);
    if (!view || view.expires <= Date.now()) {
      throw new DownloadError('These formats have expired. Select View again.', 410);
    }
    option = view.options.find(item => item.id === data.optionId);
    if (!option) throw new DownloadError('Select an available download format.');
    duration = view.response.duration;
    if (data.trim && option.kind === 'video') {
      const {start,end} = data.trim;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > (duration || 86400))
        throw new DownloadError('Choose a valid video interval.');
      section = {start,end};
      duration = end-start;
    }
    if (option.kind === 'gif') {
      const start = data.start ?? 0;
      const duration = view.response.duration;
      if (!Number.isSafeInteger(start) || start < 0 || (duration && start >= duration)) {
        throw new DownloadError('Choose a start time within the video in whole seconds.');
      }
      gifLength = data.length ?? GIF_SECONDS;
      if (!Number.isInteger(gifLength) || gifLength < 1 || gifLength > GIF_SECONDS) throw new DownloadError('Choose 1–15 seconds.');
      if (start || !duration || duration > gifLength) {
        section = { start, end: Math.min(start + gifLength, duration || Infinity) };
      }
    }
    url = view.url;
    metadata = view.metadata;
  } else {
    url = normalizeUrl(data?.url);
  }
  if (jobs.size >= MAX_JOBS) throw new DownloadError('The server is busy. Try again in a moment.', 503);

  const job = { id: randomUUID(), token: data.token, progress: { stage: 'Preparing' } };
  jobs.set(job.id, job);
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);

  try {
    job.directory = await mkdtemp(join(tmpdir(), 'video-download-'));
    const { stdout, output } = await runDownloader(job, url, controller.signal, option, metadata, section);
    if (controller.signal.aborted) throw new DownloadError('Download canceled.', 499);
    const name = basename(stdout.trim().split('\n').at(-1));
    if (!name || !fileTypes[extname(name).toLowerCase()]) throw explainFailure(output);
    const source = join(job.directory, name);
    const file = await stat(source).catch(error => {
      if (error.code === 'ENOENT') throw explainFailure(output);
      throw error;
    });
    if (!file.size) throw new DownloadError('No downloadable video was found at this link.', 422);
    let saved = { source, bytes: file.size };
    if (option?.kind === 'gif') {
      job.progress = { stage: 'Creating GIF' };
      saved = await encodeGif(source, controller.signal, gifLength, data.gif);
    } else if (data.compress && fileTypes[extname(name).toLowerCase()].startsWith('video/')) {
      const bitrate = targetRate(data.target, duration);
      try {
        saved = await compressVideo(source, {
          bitrate,
          onTime: trackEncoding(job, duration),
          signal: controller.signal,
          onProcess: child => { job.child = child; },
        });
      } catch (error) {
        if (controller.signal.aborted) throw new DownloadError('Download canceled.', 499);
        console.error('Compression failed:', error.message);
        saved = { source, bytes: file.size, originalBytes: file.size, compression: 'failed' };
      }
    }
    if (controller.signal.aborted) throw new DownloadError('Download canceled.', 499);
    const fileName = await saveLocalFile(saved.source, renamed(basename(saved.source),data.name));
    json(res, 200, {
      fileName, folder: basename(downloadDirectory), bytes: saved.bytes,
      originalBytes: saved.originalBytes, compression: saved.compression,
    });
  } finally {
    res.off('close', abort);
    await removeJob(job);
  }
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Vary', 'Origin');
  try {
    if (![`${HOST}:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) {
      throw new DownloadError('The local downloader can only be reached on loopback.', 403);
    }
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) {
      throw new DownloadError('This website is not authorized to use the local downloader.', 403);
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    const path = new URL(req.url, 'http://localhost').pathname;
    const routes = ['/api/health', '/api/info', '/api/download', '/api/estimate', '/api/progress', '/api/compress', '/api/preview'];
    if (req.method === 'OPTIONS' && routes.includes(path)) {
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Job, X-Duration, X-Target, X-Name');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204);
      res.end();
    } else if (req.method === 'POST' && routes.includes(path)) {
      if (path === '/api/health') {
        await readJson(req);
        json(res, 200, { missing: await checkTools() });
      } else if (path === '/api/info') await inspectVideo(req, res);
      else if (path === '/api/preview') await previewClip(req, res);
      else if (path === '/api/compress') await compressLocal(req, res);
      else if (path === '/api/progress') {
        const { token } = await readJson(req);
        const job = token && [...jobs.values()].find(item => item.token === token);
        json(res, 200, job?.progress || {});
      }
      else if (path === '/api/estimate') await estimateCompression(req, res);
      else await prepareDownload(req, res);
    } else {
      throw new DownloadError('Page not found.', 404);
    }
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (!(error instanceof DownloadError)) console.error(error);
    json(res, error.status || 500, { error: error instanceof DownloadError ? error.message : 'Something went wrong. Please try again.' });
  }
});

server.listen(PORT, HOST, () => console.log(`Local downloader is running at http://${HOST}:${PORT}. Files are saved in ${downloadDirectory}.`));
const cacheTimer = setInterval(pruneViews, 60_000);
cacheTimer.unref();

async function shutdown() {
  server.close();
  clearInterval(cacheTimer);
  await Promise.all([...jobs.values()].map(removeJob));
  await rm(cacheDirectory, { recursive: true, force: true });
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
