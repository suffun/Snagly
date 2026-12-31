const form = document.querySelector('#download-form');
const input = document.querySelector('#video-url');
const viewButton = document.querySelector('#view-button');
const viewLabel = document.querySelector('#button-label');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const title = document.querySelector('#video-title');
const duration = document.querySelector('#video-duration');
const formats = document.querySelector('#formats');
const compressInput = document.querySelector('#compress-video');
const localApi = 'http://127.0.0.1:3001';

let lookup;
let downloading = false;
let currentInfo;
let estimation;
const sizeRows = new Map();

function showStatus(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

async function post(path, body, signal) {
  const response = await fetch(`${localApi}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Try again.');
  return result;
}

function showError(error) {
  showStatus(error instanceof TypeError ? 'Start the local downloader or allow local network access, then try again.' : error.message, 'error');
}

function updateViewButton() {
  viewButton.disabled = !input.value.trim() || Boolean(lookup) || downloading;
  viewButton.classList.toggle('is-loading', Boolean(lookup));
  viewLabel.textContent = lookup ? 'Viewing…' : 'View';
}

function clearResults() {
  estimation?.abort();
  estimation = undefined;
  currentInfo = undefined;
  sizeRows.clear();
  results.hidden = true;
  formats.replaceChildren();
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const remainder = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return 'Size varies';
  const megabytes = bytes / 1048576;
  if (megabytes >= 1024) return `~${(megabytes / 1024).toFixed(1)} GB`;
  if (megabytes < 1) return `~${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `~${megabytes.toFixed(megabytes < 10 ? 1 : 0)} MB`;
}

function renderOptions(info) {
  currentInfo = info;
  sizeRows.clear();
  title.textContent = info.title;
  duration.textContent = formatDuration(info.duration);
  const rows = info.options.map(option => {
    const row = document.createElement('li');
    row.className = 'format-row';

    const detail = document.createElement('div');
    detail.className = 'format-detail';
    const quality = document.createElement('strong');
    quality.textContent = option.label;
    const type = document.createElement('span');
    type.textContent = option.kind === 'audio' ? 'Audio · 192 kbps' : option.extension.toUpperCase();
    detail.append(quality, type);

    const size = document.createElement('span');
    size.className = 'file-size';
    size.setAttribute('aria-live', 'polite');
    size.textContent = formatSize(option.bytes);
    sizeRows.set(option.id, size);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'format-button';
    button.setAttribute('aria-label', `Download ${option.label} ${option.kind === 'audio' ? 'audio' : option.extension.toUpperCase()}`);
    const icon = document.createElement('span');
    icon.className = 'download-icon';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = 'Download';
    button.append(icon, label);
    button.addEventListener('click', () => downloadFormat(info.viewId, option, button, label));
    row.append(detail, size, button);
    return row;
  });
  formats.replaceChildren(...rows);
  results.hidden = false;
  updateCompressionSizes();
}

function displaySize(option) {
  const cell = sizeRows.get(option.id);
  if (!cell) return;
  cell.replaceChildren();
  cell.removeAttribute('title');
  if (!compressInput.checked || option.kind === 'audio') {
    cell.textContent = formatSize(option.bytes);
    return;
  }
  const original = document.createElement('span');
  original.className = 'original-size';
  original.textContent = formatSize(option.bytes);
  const estimate = document.createElement('strong');
  estimate.className = 'estimated-size';
  estimate.textContent = option.estimate ? (option.estimate.actual ? `Saved ${formatSize(option.estimate.bytes).replace('~', '')}` : `Est. ${formatSize(option.estimate.bytes)}`) : option.estimateError ? 'Estimate unavailable' : 'Estimating…';
  if (option.estimateError) cell.title = option.estimateError;
  cell.append(original, estimate);
}

async function updateCompressionSizes() {
  estimation?.abort();
  estimation = undefined;
  if (!currentInfo) return;
  const info = currentInfo;
  for (const option of info.options) displaySize(option);
  if (!compressInput.checked || downloading) return;
  const controller = new AbortController();
  estimation = controller;
  for (const option of info.options) {
    if (option.kind !== 'video' || option.estimate) continue;
    if (controller.signal.aborted) return;
    delete option.estimateError;
    displaySize(option);
    try {
      const estimate = await post('/api/estimate', { viewId: info.viewId, optionId: option.id }, controller.signal);
      if (controller.signal.aborted || currentInfo !== info) return;
      option.estimate = estimate;
    } catch (error) {
      if (controller.signal.aborted || currentInfo !== info) return;
      option.estimateError = error.message;
    }
    displaySize(option);
  }
  if (estimation === controller) estimation = undefined;
}

compressInput.addEventListener('change', updateCompressionSizes);

input.addEventListener('input', () => {
  lookup?.abort();
  lookup = undefined;
  clearResults();
  showStatus('');
  updateViewButton();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const url = input.value.trim();
  if (!url || lookup || downloading) return;

  const controller = new AbortController();
  lookup = controller;
  clearResults();
  updateViewButton();
  showStatus('Finding available formats…');

  try {
    const info = await post('/api/info', { url }, controller.signal);
    if (lookup !== controller) return;
    renderOptions(info);
    showStatus('');
  } catch (error) {
    if (lookup === controller && error.name !== 'AbortError') showError(error);
  } finally {
    if (lookup === controller) {
      lookup = undefined;
      updateViewButton();
    }
  }
});

async function downloadFormat(viewId, option, button, label) {
  if (downloading) return;
  estimation?.abort();
  estimation = undefined;
  downloading = true;
  input.readOnly = true;
  const buttons = formats.querySelectorAll('button');
  for (const item of buttons) item.disabled = true;
  button.classList.add('is-loading');
  label.textContent = 'Preparing…';
  const compress = compressInput.checked && option.kind === 'video';
  compressInput.disabled = true;
  updateViewButton();
  showStatus(compress ? `Downloading ${option.label} and compressing locally. Keep this page open. Long videos can take hours…` : `Preparing your ${option.label} download…`);

  try {
    const result = await post('/api/download', { viewId, optionId: option.id, compress });
    if (compress && result.bytes) {
      option.estimate = { bytes: result.bytes, actual: true };
      displaySize(option);
    }
    let message = `Saved to ${result.folder}: ${result.fileName}`;
    if (result.compression === 'compressed') {
      const reduction = Math.round((1 - result.bytes / result.originalBytes) * 100);
      message += ` · ${formatSize(result.originalBytes)} → ${formatSize(result.bytes)} (${reduction}% smaller)`;
    } else if (result.compression === 'unchanged') {
      message += ' · The original was already smaller, so it was kept.';
    } else if (result.compression === 'failed') {
      message += ' · Compression failed. The original download was saved.';
    }
    showStatus(message);
  } catch (error) {
    showError(error);
  } finally {
    downloading = false;
    input.readOnly = false;
    compressInput.disabled = false;
    for (const item of buttons) item.disabled = false;
    button.classList.remove('is-loading');
    label.textContent = 'Download';
    updateViewButton();
    updateCompressionSizes();
  }
}

updateViewButton();
