const form = document.querySelector('#download-form');
if ('serviceWorker' in navigator) window.addEventListener('load', () => {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
});
const input = document.querySelector('#video-url');
const viewButton = document.querySelector('#view-button');
const viewLabel = document.querySelector('#button-label');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const title = document.querySelector('#video-title');
const duration = document.querySelector('#video-duration');
const formats = document.querySelector('#formats');
const compressInput = document.querySelector('#compress-video');
const clearButton = document.querySelector('#clear');
clearButton.addEventListener('click', () => {
  input.value = '';
  input.dispatchEvent(new Event('input'));
  input.focus();
});
const localApi = 'http://127.0.0.1:3001';
document.querySelector('#help').onclick = () => document.querySelector('dialog').showModal();

let lookup;
let downloading = false;
let currentInfo;
let estimation;
const $ = selector => document.querySelector(selector);
const quality = $('#quality');
const start = $('#start');
const lengthInput = $('#length');
const scrub = $('#scrub');
const save = $('#save');
const preview = $('#local-preview');
const meter = $('#meter');
const target = $('#target');
let clipRequest, loadedStart, autoFetch;
const renamed = () => $('#rename').value.trim().replace(/[^\p{L}\p{N} _-]/gu,'_');
const gifOptions = () => ({width:+$('#edge').value,fps:+$('#fps').value,speed:+$('#speed').value});
const container = () => kind === 'audio' ? 'wav' : $('#container').value.toLowerCase();
function trimRange() {
  if (kind !== 'video' || !$('#cut').open) return;
  const start = +$('#cut-from').value;
  const end = +$('#cut-to').value || currentInfo.duration;
  if (start === 0 && end === currentInfo.duration) return;
  return {start,end};
}
function secondsSelected() {
  const range = trimRange();
  return range ? range.end-range.start : currentInfo.duration;
}
const before = $('#before');
const after = $('#after');
const seekCompare = $('#compare-time');
const keep = $('#keep');
let offset = 0;
function stopCompare() {
  before.pause();
  after.pause();
  $('#sync').textContent = 'Play';
}
function releaseComparison() {
  $('#edit-result').hidden = true;
  $('#edit-result').onclick = null;
  if (after.src) {
    stopCompare();
    URL.revokeObjectURL(after.src);
    before.removeAttribute('src');
    after.removeAttribute('src');
    keep.removeAttribute('href');
    preview.hidden = false;
  }
  $('#compare').hidden = true;
}
function compareResult(anchor, bytes) {
  releaseComparison();
  preview.pause();
  preview.hidden = true;
  offset = trimRange()?.start || 0;
  before.onloadedmetadata = () => { before.currentTime = offset; };
  after.onloadedmetadata = () => { seekCompare.max = after.duration; };
  before.src = preview.src;
  after.src = keep.href = anchor.href;
  keep.download = anchor.download;
  keep.textContent = '↓ Save '+container().toUpperCase();
  $('#savings').textContent = formatSize(localFile.size)+' original → '+formatSize(bytes)+' result';
  seekCompare.value = 0;
  $('#compare').hidden = false;
  $('#compare').scrollIntoView({block:'nearest'});
}
keep.onclick = () => {
  store('recent',[keep.download,...read('recent',[])].slice(0,10));
  $('#outcome').textContent = 'Download requested · '+keep.download;
};
$('#adjust-again').onclick = () => {
  refresh();
  results.scrollTop = 0;
};
$('#reveal').oninput = event => $('.split').style.setProperty('--divide',event.target.value+'%');
seekCompare.oninput = () => {
  after.currentTime = seekCompare.valueAsNumber;
  before.currentTime = offset + after.currentTime;
};
$('#sync').onclick = async () => {
  if (!after.paused) return stopCompare();
  if (after.ended) after.currentTime = 0;
  before.currentTime = after.currentTime + offset;
  try {
    await Promise.all([before.play(),after.play()]);
    $('#sync').textContent = 'Pause';
  } catch {
    stopCompare();
    $('#outcome').textContent = 'Comparison playback unavailable. You can still save your file.';
  }
};
after.ontimeupdate = () => {
  seekCompare.value = after.currentTime;
  if (!after.paused && Math.abs(before.currentTime-offset-after.currentTime) > .13)
    before.currentTime = after.currentTime + offset;
};
after.onended = stopCompare;
let kind, localFile;

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing */ }
}
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const skies = ['day', 'sunset', 'night', 'sunrise'];
function theme(sky) {
  if (!skies.includes(sky)) sky = 'day';
  document.querySelectorAll('.sky-transition').forEach(layer => layer.remove());
  const sameBrightness = document.body.classList.contains('night') === (sky === 'night');
  const previous = getComputedStyle(document.body).backgroundImage;
  const next = skies[(skies.indexOf(sky) + 1) % skies.length];
  for (const mode of skies) document.body.classList.toggle(mode, mode === sky);
  const chromeColor = {day:'#c4ebff',sunset:'#ffd1bd',night:'#091530',sunrise:'#dbcafa'}[sky];
  $('meta[name="theme-color"]').content = chromeColor;
  document.documentElement.style.backgroundColor = chromeColor;
  if (sameBrightness && previous !== 'none' && document.readyState === 'complete' && motion.matches) {
    const skyLayer = document.createElement('div');
    skyLayer.className = 'sky-transition';
    skyLayer.style.backgroundImage = previous;
    document.body.prepend(skyLayer);
    skyLayer.animate([{opacity:1},{opacity:0}],750).onfinish = () => skyLayer.remove();
  }
  $('#theme').textContent = {day:'☀', sunset:'◒', night:'☾',sunrise:'☼'}[sky];
  $('#theme').title = $('#theme').ariaLabel = 'Switch to ' + next;
  $('#theme').onclick = () => { store('sky',next); theme(next); };
}
theme(read('sky', read('night',false) ? 'night' : 'day'));
document.body.dataset.season = ['winter','spring','summer','autumn'][Math.floor(((new Date().getMonth()+1)%12)/3)];
let rest, hideQuip, reaction = 0;
function say(message) {
  const quip = $('#quip');
  quip.textContent = message;
  quip.hidden = false;
  clearTimeout(hideQuip);
  hideQuip = setTimeout(() => { quip.hidden = true; },2500);
}
function wake() {
  document.body.classList.remove('asleep');
  clearTimeout(rest);
  rest = setTimeout(() => {
    if (!downloading && preview.paused) document.body.classList.add('asleep');
  }, 45000);
}
for (const event of ['pointermove','keydown','pointerdown']) document.addEventListener(event,wake);
wake();
function celebrate(element) {
  bubble();
  if (!motion.matches) return;
  const box = element.getBoundingClientRect();
  for (let i=0; i<24; i++) {
    const bit = document.createElement('i');
    bit.className = 'confetti';
    bit.style.left = box.left + box.width/2 + 'px';
    bit.style.top = box.top + box.height/2 + 'px';
    bit.style.backgroundColor = ['#ff7153','#ffca55','#69d6ff','#ae9aff'][i%4];
    document.body.append(bit);
    const x = Math.random()*300-150;
    const height = Math.random()*130+45;
    bit.animate([{transform:'scale(.4)'},{transform:'translate('+x+'px,-'+height+'px) rotate(200deg)'},{transform:'translate('+x*1.3+'px,35px) rotate(360deg)',opacity:0}],950+i*13).onfinish = () => bit.remove();
  }
}
$('#snappy').onclick = () => {
  wake();
  grab();
  say(['Hi, I’m Snappy!','Claws ready!','One more wave?','Feeling snappy!','Meet Pebble, my starfish!'][reaction++ % 5]);
  if (reaction % 5 === 0 && motion.matches) $('.buddy').animate([{rotate:'0deg'},{rotate:'360deg'}],800);
  if (reaction % 3 === 0 && motion.matches) $('.rider').animate([
    {transform:'rotate(-8deg)'},{transform:'translateY(-34px) rotate(10deg)'},{transform:'rotate(-8deg)'}
  ],650);
  if (reaction % 2 === 0) celebrate($('#snappy'));
};
$('#recent').onclick = () => {
  const entries = read('recent', []);
  $('#entries').replaceChildren(...entries.map(entry => {
    const li = document.createElement('li');
    li.textContent = entry;
    return li;
  }));
  if (!entries.length) $('#entries').textContent = 'No downloads yet.';
  $('#forget').hidden = !entries.length;
  $('#history-panel').showModal();
};
$('#forget').onclick = () => {
  store('recent', []);
  $('#history-panel').close();
};

document.addEventListener('pointermove', event => {
  if (!motion.matches || event.pointerType !== 'mouse') return;
  const box = $('.art').getBoundingClientRect();
  const dx = event.clientX - box.left - box.width / 2;
  const dy = event.clientY - box.top - box.height * .43;
  const scale = 7 / Math.max(70, Math.hypot(dx, dy));
  $('.art').style.setProperty('--sway', (dx * scale) + 'px');
  $('.sea').style.setProperty('--tide', (-dx * scale * 2) + 'px');
  $('#look').setAttribute('transform', 'translate(' + (dx * scale - 4) + ' ' + (dy * scale - 5) + ')');
});
function grab() {
  if (motion.matches) $('.claw').animate([
    {transform:'rotate(0)'}, {transform:'rotate(24deg) translate(16px,10px)'}, {transform:'rotate(0)'}
  ], 550);
}
input.addEventListener('paste', grab);

const connection = $('#connection');
const checkButton = $('#check-helper');
let diagnosticId = 0;
async function checkHelper() {
  const id = ++diagnosticId;
  const message = $('#connection-status');
  checkButton.disabled = true;
  message.textContent = 'Checking this device…';
  try {
    const {missing} = await post('/api/health',{},AbortSignal.timeout(6500));
    if (id !== diagnosticId) return;
    message.textContent = missing.length ? 'Connected. Install or check '+missing.join(', ')+', then check again.' :
      'Connected · All three tools are available.';
    if (!missing.length && connection.dataset.retry === 'link' && !$('#recovery').hidden && input.value.trim()) {
      connection.close();
      form.requestSubmit();
    }
  } catch (error) {
    if (id !== diagnosticId) return;
    message.textContent = error.status === 404 ? 'Restart the updated local helper to enable diagnostics.' :
      'Couldn’t reach the helper. Check that it’s running on this device and local access is allowed.';
  } finally {
    if (id === diagnosticId) checkButton.disabled = false;
  }
}
connection.onclose = () => { diagnosticId++; };
checkButton.onclick = checkHelper;
for (const button of document.querySelectorAll('.helper-help')) button.onclick = () => {
  connection.dataset.retry = button.closest('#recovery') ? 'link' : '';
  connection.showModal();
  checkHelper();
};
$('#retry-link').onclick = () => form.requestSubmit();
function showStatus(message, state = '') {
  $('#recovery').hidden = state !== 'error' || !input.value.trim();
  status.textContent = message;
  status.dataset.state = state;
  document.body.dataset.mood = state;
}

async function post(path, body, signal) {
  const response = await fetch(`${localApi}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Something went wrong. Try again.'),{status:response.status});
  return result;
}

function showError(error) {
  const message = error instanceof TypeError ? 'Can’t reach the local helper. Check the connection below.' :
    error.status === 422 ? error.message+' Try a public post with a playable video.' : error.message;
  showStatus(message,'error');
}

function updateViewButton() {
  const hasLink = Boolean(input.value.trim());
  clearButton.hidden = !hasLink || downloading;
  viewButton.disabled = Boolean(lookup) || downloading;
  viewButton.classList.toggle('has-link', hasLink);
  form.setAttribute('aria-busy',String(Boolean(lookup)));
  viewButton.classList.toggle('is-loading', Boolean(lookup));
  viewLabel.textContent = lookup ? 'Finding…' : hasLink ? 'View' : 'Paste';
}

function clearResults() {
  estimation?.abort();
  estimation = undefined;
  currentInfo = undefined;
  delete save.dataset.expired;
  clipRequest?.abort();
  releaseComparison();
  $('#rename').value = '';
  $('#cut').open = false;
  $('#cut-from').value = 0;
  $('#cut-to').value = '';
  target.value = '';
  $('#playclip').hidden = true;
  $('#clip-status').textContent = '';
  $('#frames').hidden = true;
  if (preview.hasAttribute('src')) {
    preview.onloadedmetadata = preview.onerror = null;
    URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src');
    preview.load();
    localFile = null;
  }
  $('#thumb').hidden = preview.hidden = true;
  $('#outcome').textContent = '';
  meter.hidden = true;
  compressInput.checked = false;
  results.hidden = true;
  document.body.classList.remove('fishing-now','has-result');
  $('#thumb').onload = null;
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

function selected() {
  return currentInfo.options.find(o => o.kind === kind && (kind !== 'video' || o.id === quality.value));
}
function timeline() {
  const total = currentInfo.duration;
  if (!localFile && loadedStart !== start.valueAsNumber) {
    clipRequest?.abort();
    preview.pause();
    preview.hidden = true;
    $('#frames').hidden = true;
    $('#clip-status').textContent = '';
  } else if (localFile && total && start.validity.valid) preview.currentTime = start.valueAsNumber;
  else if (!localFile && loadedStart !== null) preview.hidden = false;
  const from = start.valueAsNumber || 0;
  const to = Math.min(total || Infinity, from + (lengthInput.valueAsNumber || 0));
  scrub.value = from;
  $('#interval').textContent = 'Silent loop · ' + from + 's – ' + to + 's';
  if (!total) return;
  const range = $('#timeline div');
  range.style.left = 100 * from / total + '%';
  range.style.width = 100 * (to - from) / total + '%';
}
scrub.oninput = () => { start.value = scrub.value; timeline(); };
start.oninput = lengthInput.oninput = timeline;

const clipIn = $('#video-in'), clipOut = $('#video-out');
function updateStrip() {
  const total = currentInfo.duration;
  const strip = $('#video-strip');
  strip.hidden = !(localFile && total && kind === 'video' && $('#cut').open);
  const canvas = $('#frames');
  const parent = strip.hidden ? $('#trim') : strip;
  if (canvas.parentElement !== parent) parent.prepend(canvas);
  if (localFile && total && (kind === 'gif' || !strip.hidden) && canvas.hidden && !currentInfo.drawingFrames) {
    const info = currentInfo;
    info.drawingFrames = true;
    filmstrip(localFile,total).finally(() => { info.drawingFrames = false; });
  }
  if (strip.hidden) return;
  clipIn.max = clipOut.max = Math.ceil(total*10)/10;
  clipIn.value = $('#cut-from').value || 0;
  clipOut.value = $('#cut-to').value || clipOut.max;
  strip.style.setProperty('--start',100*clipIn.value/clipIn.max+'%');
  strip.style.setProperty('--end',100*(1-clipOut.value/clipOut.max)+'%');
}
clipIn.oninput = clipOut.oninput = event => {
  const left = event.target === clipIn;
  if (left) clipIn.value = Math.min(+clipIn.value,+clipOut.value-.1);
  else clipOut.value = Math.max(+clipOut.value,+clipIn.value+.1);
  $('#cut-from').value = clipIn.value;
  $('#cut-to').value = +clipOut.value >= currentInfo.duration ? '' : clipOut.value;
  preview.currentTime = left ? +clipIn.value : Math.max(+clipIn.value,+clipOut.value-.1);
  refresh();
};
function loopSelection() {
  if (!currentInfo || kind !== 'gif' || !preview.duration) return;
  const from = localFile ? +start.value : 0;
  if (preview.currentTime < from || preview.currentTime >= from + +lengthInput.value || preview.ended) {
    preview.currentTime = from;
    if (preview.paused && !downloading && !preview.hidden) preview.play().catch(()=>{});
  }
}
preview.addEventListener('play', loopSelection);
preview.addEventListener('ended', loopSelection);
preview.addEventListener('timeupdate', () => { if (!preview.paused) loopSelection(); });

async function refresh() {
  estimation?.abort();
  meter.hidden = true;
  $('#outcome').textContent = '';
  document.body.dataset.mood = '';
  const o = selected();
  $('#repair').hidden = true;
  $('#processing').textContent = localFile ? 'In browser · No upload' : 'Local helper · Saved on this device';
  updateStrip();
  preview.playbackRate = kind === 'gif' ? +$('#speed').value : 1;
  releaseComparison();
  $('#convert').hidden = !localFile || kind !== 'video';
  $('#cut').hidden = kind !== 'video';
  const compress = kind === 'video' && (localFile || compressInput.checked);
  $('#target-box').hidden = !compress;
  $('#playclip').hidden = !!localFile || !currentInfo.options.some(item => item.kind === 'gif');
  if (kind !== 'gif' && start.value !== '0') {
    start.value = 0;
    timeline();
  }
  $('#video-options').hidden = !!localFile || kind !== 'video';
  $('#note').hidden = !compress;
  $('#trim').hidden = kind !== 'gif';
  for (const button of formats.children) button.ariaPressed = String(button.value === kind);
  save.textContent = '↓  Download ' + o.extension.toUpperCase();
  const size = $('#size');
  if (motion.matches && !results.hidden) size.animate([{opacity:.4,translate:'0 4px'},{opacity:1,translate:'0 0'}],200);
  const lastSpeed = read('speed',0);
  const speed = lastSpeed || (navigator.connection?.downlink || 0)*125000;
  const estimateBytes = trimRange() && currentInfo.duration ? o.bytes*secondsSelected()/currentInfo.duration : o.bytes;
  $('#eta').textContent = !localFile && speed > 0 && estimateBytes > 0 && kind === 'video' ?
    'Transfer estimate · '+formatDuration(Math.ceil(estimateBytes/speed))+(lastSpeed?' at your last speed':' at the estimated network speed') : '';
  size.textContent = kind === 'gif' ? '15 fps · up to 480 px' : formatSize(o.bytes);
  if (kind === 'gif') size.textContent = $('#fps').value+' fps · up to '+$('#edge').value+' px';
  if (localFile) {
    save.textContent = kind === 'gif' ? 'Create GIF' : kind === 'audio' ? 'Extract WAV' : 'Convert to '+$('#container').value;
    $('#note').textContent = 'Your original stays untouched. Size and quality estimates are approximate.';
  } else $('#note').textContent = 'Local HEVC compression can reduce quality. Actual size may vary.';
  if (trimRange()) size.textContent = secondsSelected()>0 ? 'Clip · '+secondsSelected().toFixed(1)+'s' : 'Check clip times';
  if (save.dataset.expired) save.textContent = 'Refresh formats';
  if (!compress) return;
  const validTarget = updateRate();
  if (localFile) {
    const plan = localPlan();
    const original = formatSize(localFile.size);
    const projected = target.value && !validTarget ? 'Check target' :
      plan.helper && !target.value ? 'Auto · size varies with content' :
      plan.bytes > 0 ? formatSize(plan.bytes)+' target' : 'Reading duration…';
    size.textContent = original+' → '+projected;
    $('#processing').textContent = plan.helper ? 'Local helper · HEVC MP4 on this device' :
      plan.special ? 'In browser · No upload' : 'In browser · Local helper if the codec is unsupported';
    if (plan.helper) $('#note').textContent = 'Large or unsupported videos use local FFmpeg. HEVC playback support is required.';
    if (plan.special && plan.bytes > plan.limit) $('#rate').textContent = 'Choose a target below '+plan.limit/1048576+' MB or shorten the clip.';
    save.textContent = (trimRange() ? 'Export clip · ' : 'Compress to ')+$('#container').value;
  } else if (validTarget && target.value) {
    size.textContent = formatSize(o.bytes)+' → '+formatSize(target.valueAsNumber*1048576)+' target';
  }
  if (localFile || target.value || trimRange()) return;
  const controller = estimation = new AbortController();
  size.textContent += ' → Estimating…';
  try {
    const estimate = o.estimate || await post('/api/estimate', {viewId:currentInfo.viewId, optionId:o.id}, controller.signal);
    if (controller.signal.aborted) return;
    o.estimate = estimate;
    size.textContent = formatSize(o.bytes) + ' → ' + formatSize(estimate.bytes) + ' estimated';
  } catch {
    if (!controller.signal.aborted) size.textContent = formatSize(o.bytes) + ' · Estimate unavailable';
  }
}
quality.onchange = () => {store('quality',quality.value);refresh();};
compressInput.onchange = refresh;
for (const id of ['container','fps','edge','speed','cut-from','cut-to']) $('#'+id).onchange = refresh;
$('#cut').ontoggle = () => { if (currentInfo && !downloading) refresh(); };
$('#presets').onclick = event => {
  if (event.target.tagName !== 'BUTTON') return;
  target.value = parseInt(event.target.textContent) || '';
  refresh();
};
// Prefer sharpness up to 720p, then discount extra pixels for small screens.
function recommendVideo(videos) {
  const ranked = videos.filter(o => o.bytes > 0 && parseInt(o.label) > 0);
  if (ranked.length < 2) return videos.find(o => o.label === '720p') || videos[0];
  const score = o => {
    const height = parseInt(o.label);
    const quality = Math.min(height,720) + Math.max(0,height-720)*.28;
    return quality / Math.pow(o.bytes,.38);
  };
  return ranked.reduce((best,o) => score(o) > score(best) ? o : best);
}
function renderOptions(info) {
  currentInfo = info;
  title.textContent = info.title;
  duration.textContent = formatDuration(info.duration);
  if (info.thumbnail) {
    const thumb = $('#thumb');
    thumb.onerror = () => { thumb.hidden = true; document.body.classList.remove('fishing-now'); };
    thumb.hidden = false;
    thumb.onload = () => {
      if (!motion.matches || currentInfo !== info) {
        document.body.classList.remove('fishing-now');
        return;
      }
      const card = thumb.cloneNode();
      card.removeAttribute('id');
      card.className = 'catch';
      document.body.append(card);
      const hook = $('.fishing circle').getBoundingClientRect();
      const hand = $('.claw').getBoundingClientRect();
      const dest = thumb.getBoundingClientRect();
      const line = $('.line');
      line.animate([{transform:'scaleY(1)'},{transform:'scaleY(.22)'}],{duration:600,easing:'ease-out'});
      grab();
      card.animate([
        {left:hook.left+'px',top:hook.bottom+'px',opacity:0,transform:'rotate(12deg)'},
        {left:hook.left+'px',top:hook.top+'px',opacity:1,offset:.14},
        {left:hand.left+'px',top:hand.top+'px',opacity:1,transform:'rotate(-14deg)',offset:.55},
        {left:dest.left+'px',top:dest.top+'px',opacity:0}
      ],1100).onfinish = () => {
        card.remove();
        if (currentInfo === info) document.body.classList.remove('fishing-now');
      };
    };
    thumb.src = info.thumbnail;
  } else {
    document.body.classList.remove('fishing-now');
  }
  $('#trim').hidden = $('#video-options').hidden = $('#note').hidden = true;
  {
    const videos = info.options.filter(o => o.kind === 'video');
    const recommended = recommendVideo(videos);
    const largest = videos[0];
    const saved = recommended?.bytes && largest.bytes ? Math.round(100*(1-recommended.bytes/largest.bytes)) : 0;
    $('#recommend').textContent = videos.length < 2 ? '' :
      '★ '+recommended.label+(saved > 0 ? ' · about '+saved+'% smaller than '+largest.label : ' · recommended');
    quality.replaceChildren(...videos.map(o => new Option(o.label+' · '+o.extension.toUpperCase()+' · '+formatSize(o.bytes)+(recommended === o?' ★':''),o.id)));
    const preferred = videos.find(o => o.id === read('quality','')) || recommended;
    if (preferred) quality.value = preferred.id;
    kind = !localFile && info.options.some(o => o.kind === read('kind','')) ? read('kind','') : info.options[0].kind;
    loadedStart = null;
    for (const [value, label] of Object.entries({ video:'Video', audio:'Audio · MP3', gif:'GIF' })) {
      if (!info.options.some(o => o.kind === value)) continue;
      const button = document.createElement('button');
      button.value = value;
      button.textContent = localFile && value === 'audio' ? 'Audio · WAV' : label;
      button.onclick = () => { kind = value; if (!localFile) store('kind',value); refresh(); };
      formats.append(button);
    }
    start.value = 0;
    lengthInput.value = Math.min(15, Math.ceil(info.duration || 15));
    scrub.hidden = $('#timeline').hidden = !info.duration;
    if (info.duration) scrub.max = start.max = Math.ceil(info.duration) - 1;
    else start.removeAttribute('max');
    timeline();
    refresh();
  }
  document.body.classList.add('has-result');
  results.hidden = false;
  results.scrollIntoView({block:'nearest'});
}
$('#close-result').onclick = () => { clearResults(); showStatus(''); input.focus(); };
$('#download-mode').onclick = () => input.focus();
$('#choose').onclick = () => $('#compression-file').click();
$('#compression-file').onchange = event => { pick(event.target.files); event.target.value = ''; };
function pick(files, mode = 'video') {
  const [file] = files;
  if (!file || downloading) return;
  if (files.length > 1 || /\.(gif|jpe?g|webp|png)$/i.test(file.name)) {
    window.openStudio(Array.from(files));
    return;
  }
  $('#studio').close();
  input.value = '';
  input.dispatchEvent(new Event('input'));
  if (!/\.(mp4|mov|mkv|webm|avi)$/i.test(file.name) || !file.size || file.size > 8 * 1024 ** 3) {
    showStatus('Choose an MP4, MOV, MKV, WebM or AVI file up to 8 GB.', 'error');
    return;
  }
  localFile = file;
  preview.hidden = false;
  preview.src = URL.createObjectURL(file);
  preview.onerror = () => { preview.hidden = true; };
  const info = {title:file.name,options:[
    {kind:'video',id:'local',label:'Original',extension:'mp4',bytes:file.size},
    {kind:'audio',id:'wav',label:'WAV',extension:'wav'},
    {kind:'gif',id:'gif',label:'GIF',extension:'gif'}
  ]};
  preview.onloadedmetadata = () => {
    if (currentInfo !== info || !Number.isFinite(preview.duration)) return;
    info.duration = preview.duration;
    duration.textContent = formatDuration(info.duration);
    scrub.hidden = $('#timeline').hidden = false;
    scrub.max = start.max = Math.ceil(info.duration) - 1;
    lengthInput.value = Math.min(15,Math.ceil(info.duration));
    refresh();
    if (kind === "gif") timeline();

  };
  renderOptions(info);
  if (mode === 'gif') { kind = 'gif'; refresh(); }
}
document.ondragover = event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.add('dropping');
};
document.ondragleave = event => { if (!event.relatedTarget) document.body.classList.remove('dropping'); };
document.ondrop = event => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  pick(event.dataTransfer.files);
};

input.addEventListener('input', () => {
  let host = '';
  try { host = new URL(input.value.trim().replace(/^(?!https?:)/i,'https://')).hostname; } catch {}
  const services = [/(^|\.)(youtube\.com|youtu\.be)$/, /(^|\.)(x|twitter)\.com$/, /(^|\.)(reddit\.com|redd\.it)$/, /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/];
  document.querySelectorAll('.platforms span').forEach((el,i) => el.classList.toggle('detected', services[i].test(host)));
  clearTimeout(autoFetch);
  if (services.some(pattern => pattern.test(host)) && !/\s/.test(input.value.trim())) {
    autoFetch = setTimeout(() => form.requestSubmit(),650);
  }
  lookup?.abort();
  lookup = undefined;
  clearResults();
  showStatus('');
  updateViewButton();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  clearTimeout(autoFetch);
  const url = input.value.trim();
  if (lookup || downloading) return;
  if (!url) {
    try {
      const link = (await navigator.clipboard.readText()).trim();
      if (input.value.trim() || downloading) return;
      if (!link || link.length > 2048) throw new Error();
      grab();
      input.value = link;
      input.dispatchEvent(new Event('input'));
    } catch {
      showStatus('Paste a link directly into the field to continue.');
    }
    input.focus();
    return;
  }

  const controller = new AbortController();
  lookup = controller;
  clearResults();
  updateViewButton();
  document.body.classList.add('fishing-now');
  showStatus('Finding available formats…');

  try {
    const info = await post('/api/info', { url }, controller.signal);
    if (lookup !== controller) return;
    if (!info.options?.length) throw new Error('No formats found. Try a public video link.');
    renderOptions(info);
    showStatus('');
  } catch (error) {
    if (lookup === controller) document.body.classList.remove('fishing-now');
    if (lookup === controller && error.name !== 'AbortError') showError(error);
  } finally {
    if (lookup === controller) {
      lookup = undefined;
      updateViewButton();
    }
  }
});

function progress({stage, fraction, eta, speed}) {
  if (!stage) return;
  if (speed > 0) store('speed',speed);
  document.body.style.setProperty('--surf',speed > 0 ? Math.max(1,4/(1+speed/2000000))+'s' : '4s');
  const bar = $('progress');
  const known = Number.isFinite(fraction);
  if (known) bar.value = Math.min(1, fraction);
  else bar.removeAttribute('value');
  meter.style.setProperty('--position', (known ? bar.value * 100 : 0) + '%');
  $('#stage').textContent = stage + (known ? ' · ' + Math.round(bar.value * 100) + '%' : '')
    + (eta > 0 ? ' · about ' + formatDuration(Math.ceil(eta)) + ' left' : '');
}
save.onclick = async () => {
  if (downloading) return;
  if (save.dataset.expired) { form.requestSubmit(); return; }
  if (kind === 'video' && (localFile || compressInput.checked) && !target.reportValidity()) return;
  const trim = trimRange();
  if (trim && (!(trim.start >= 0 && trim.end > trim.start) || trim.end > (currentInfo.duration || 86400))) {
    $('#outcome').textContent = 'Choose a valid start and end time.';
    return;
  }
  if (kind === 'gif' && (!start.reportValidity() || !lengthInput.reportValidity())) return;
  estimation?.abort();
  downloading = input.readOnly = $('#options').disabled = $('#choose').disabled = $('#close-result').disabled = true;
  updateViewButton();
  showStatus('');
  releaseComparison();
  const transfer = new AbortController();
  const signal = transfer.signal;
  $('#cancel').hidden = false;
  $('#cancel').onclick = () => transfer.abort();
  $('#playclip').disabled = true;
  clipRequest?.abort();
  preview.pause();
  const token = crypto.randomUUID();
  const outcome = $('#outcome');
  if (!localFile && kind === 'video' && compressInput.checked && !selected().estimate) {
    $('#size').textContent = formatSize(selected().bytes) + ' original';
  }
  outcome.textContent = '';
  meter.hidden = false;
  progress({stage:localFile ? 'Reading file' : 'Preparing'});
  meter.scrollIntoView({block:'nearest'});
  const watch = new AbortController();
  const poll = async () => {
    try {
      const update = await post('/api/progress', {token}, watch.signal);
      if (!watch.signal.aborted) progress(update);
    } catch { /* The main request reports any connection error. */ }
    if (!watch.signal.aborted) setTimeout(() => { if (!watch.signal.aborted) poll(); }, 650);
  };
  try {
    let result;
    const mb = kind === 'video' && (localFile || compressInput.checked) ? target.valueAsNumber || 0 : 0;
    if (mb && !updateRate()) throw new Error('Choose a different size or leave the target blank.');
    if (localFile) result = await browserExport(signal);
    signal.throwIfAborted();
    if (!result) poll();
    if (!result && localFile) {
      $('#processing').textContent = 'Local helper · HEVC MP4 on this device';
      const response = await fetch(localApi + '/api/compress', {
        method:'POST', signal, body:localFile, headers:{'Content-Type':'application/octet-stream',
          'X-Job':token, 'X-Name':encodeURIComponent(renamed()), 'X-Target':String(mb), 'X-Duration':String(preview.duration || 0)}
      });
      result = await response.json();
      if (!response.ok) throw new Error(result.error);
    } else if (!result) {
      result = await post('/api/download', { target:mb, name:renamed(), trim, gif:gifOptions(),
        token, viewId:currentInfo.viewId, optionId:selected().id,
        compress:kind === 'video' && compressInput.checked,
        ...(kind === 'gif' ? {start:start.valueAsNumber, length:lengthInput.valueAsNumber} : {})
      }, signal);
    }
    progress({stage:'Complete',fraction:1});
    celebrate(meter);
    document.body.dataset.mood = 'happy';
    say(result.comparison ? 'Take a closer look!' : result.compression === 'unchanged' ? 'Already compact!' : 'Catch of the day!');
    if (result.comparison) {
      meter.hidden = true;
      outcome.textContent = 'Drag across the preview to compare, then save your result.';
      results.scrollTop = 0;
    }
    if (result.fileName) {
      store('recent', [result.fileName, ...read('recent', [])].slice(0,10));
      outcome.textContent = result.browser ? 'Download requested · ' + result.fileName : 'Saved to ' + result.folder + ' · ' + result.fileName;
    }
    if (result.compression === 'unchanged') outcome.textContent += ' The original was smaller, so it was kept.';
    if (result.compression === 'failed') outcome.textContent += ' Compression failed. Saved the original.';
    if (result.compression === 'compressed') $('#size').textContent = formatSize(result.originalBytes) + ' → ' + formatSize(result.bytes) + ' saved';
  } catch (error) {
    meter.hidden = true;
    document.body.dataset.mood = signal.aborted ? '' : 'error';
    if (!signal.aborted) say('Let’s try again.');
    $('#repair').hidden = signal.aborted || !(error instanceof TypeError || error.status === 503);
    if (error.status === 410) {
      save.textContent = 'Refresh formats';
      save.dataset.expired = 'yes';
    }
    outcome.textContent = signal.aborted ? 'Canceled.' : error instanceof TypeError ? 'Check the local downloader and network permission.' : error.message;
  } finally {
    document.body.style.removeProperty('--surf');
    $('#cancel').hidden = true;
    $('#playclip').disabled = false;
    if (!save.dataset.expired && meter.hidden && $('#compare').hidden) save.textContent = 'Retry';
    watch.abort();
    downloading = input.readOnly = $('#options').disabled = $('#choose').disabled = $('#close-result').disabled = false;
    updateViewButton();
  }
};
updateViewButton();

function localPlan() {
  const seconds = secondsSelected();
  const bytes = target.value ? target.valueAsNumber * 1048576 : localFile.size * .65 * (seconds/currentInfo.duration);
  const rate = Math.floor(bytes * 8 * .97 / seconds - 128000);
  const special = kind === 'audio' || !!trimRange() || container() === 'webm';
  const limit = (navigator.deviceMemory <= 4 ? 96 : 192)*1048576;
  const helper = kind === 'video' && !special && (!seconds || bytes > limit || rate < 64000 || !window.VideoEncoder);
  return {seconds,bytes,rate,special,helper,limit};
}
function qualityHint(rate, originalRate) {
  if (rate < 800000 || rate < originalRate*.2) return 'High risk of visible detail loss.';
  if (rate < originalRate*.5) return 'Fast motion may look softer.';
  return 'Moderate compression. Check fine details.';
}
function updateRate() {
  const mb = target.valueAsNumber;
  const seconds = secondsSelected();
  const rate = Math.floor(mb * 8388608 * .97 / seconds - 128000);
  const valid = target.validity.valid && rate >= 64000 && rate <= 200000000 && seconds > 0;
  const sourceRate = (localFile?.size || selected()?.bytes || 0)*8/currentInfo.duration;
  const plan = localFile && kind === 'video' ? localPlan() : null;
  const predicted = target.value ? rate : plan && !plan.helper ? plan.rate : 0;
  const min = Math.ceil(192000*seconds/8388608/.97*100)/100;
  $('#rate').textContent = target.value && !valid ?
    (!seconds ? 'Duration unavailable. Choose Auto.' : rate < 64000 ? 'Try at least '+min+' MB or shorten the clip.' : 'Choose a smaller target or Auto.') :
    predicted > 0 ? (predicted/1000000).toFixed(2)+' Mbps · '+
      (sourceRate && predicted >= sourceRate ? 'This target may not save space.' : qualityHint(predicted,sourceRate)) :
    'Auto prioritizes detail. Actual savings depend on the video.';
  return valid;
}
target.oninput = refresh;

async function filmstrip(blob, seconds) {
  clipRequest?.abort();
  const {signal} = clipRequest = new AbortController();
  const canvas = $('#frames');
  try {
    const media = await import('./media.bundle.js');
    signal.throwIfAborted();
    canvas.getContext('2d').clearRect(0,0,800,70);
    await media.filmstrip(blob, seconds, canvas, signal);
    if (!signal.aborted) canvas.hidden = false;
  } catch { if (!signal.aborted) canvas.hidden = true; }
}
$('#playclip').onclick = async () => {
  if (!start.reportValidity()) return;
  clipRequest?.abort();
  const {signal} = clipRequest = new AbortController();
  const from = start.valueAsNumber;
  const message = $('#clip-status');
  message.textContent = 'Preparing a short preview…';
  try {
    const response = await fetch(localApi+'/api/preview', {
      method:'POST', headers:{'Content-Type':'application/json'}, signal,
      body:JSON.stringify({viewId:currentInfo.viewId,start:from})
    });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    if (signal.aborted || from !== start.valueAsNumber) return;
    if (preview.src) URL.revokeObjectURL(preview.src);
    loadedStart = from;
    preview.hidden = false;
    $('#thumb').hidden = true;
    preview.onerror = () => { message.textContent = 'Preview unavailable in this browser.'; };
    preview.onloadedmetadata = () => {
      preview.playbackRate = kind === 'gif' ? +$('#speed').value : 1;
      message.textContent = 'Preview · ' + from + 's to ' + (from + Math.round(preview.duration)) + 's';
      filmstrip(blob,preview.duration);
    };
    preview.src = URL.createObjectURL(blob);
    preview.play().catch(() => {});
  } catch {
    if (!signal.aborted) message.textContent = 'Preview unavailable. You can still try downloading.';
  }
};

async function browserExport(signal) {
  const isGif = kind === 'gif';
  const {seconds,bytes,rate,special,helper,limit} = localPlan();
  if (kind === 'audio' && seconds > 900) throw new Error('WAV export supports up to 15 minutes.');
  if (helper) return;
  if (!isGif && kind === 'video' && special && (!seconds || bytes > limit || rate < 64000))
    throw new Error('Choose a target under '+limit/1048576+' MB and a supported bitrate for browser conversion.');
  const report = fraction => progress({stage:isGif ? 'Creating GIF' : 'Converting in browser',fraction});
  let blob;
  try {
    const media = await import('./media.bundle.js');
    signal.throwIfAborted();
    blob = isGif ? await media.gif(localFile,start.valueAsNumber,
      Math.min(lengthInput.valueAsNumber,(seconds || Infinity) - start.valueAsNumber),signal,report,gifOptions())
      : await media.compress(localFile,rate,signal,report,container(),trimRange());
  } catch {
    signal.throwIfAborted();
    if (isGif || special) throw new Error('This browser could not decode the video. Try MP4 in Chrome.');
    progress({stage:'Trying local helper'});
    return;
  }
  signal.throwIfAborted();
  if (!special && !isGif && blob.size >= localFile.size) return {compression:'unchanged'};
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = (renamed() || localFile.name.replace(/\.[^.]+$/, '')+'-snagly')+'.'+(isGif ? 'gif' : container());
  if (isGif) {
    $('#edit-result').hidden = false;
    $('#edit-result').onclick = () => window.openStudio([new File([blob],anchor.download,{type:'image/gif'})]);
  }
  if (kind === 'video') {
    compareResult(anchor,blob.size);
    return {comparison:true};
  }
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href),60000);
  return {browser:true,fileName:anchor.download,bytes:blob.size,originalBytes:localFile.size,
    compression:kind !== 'video' ? undefined : 'compressed'};
}

const panel = $('#batch-panel');
const run = $('#run');
const links = $('#links');
const batchKind = $('#batch-kind');
const completed = new Set();
$('#batch').onclick = () => panel.showModal();
links.oninput = batchKind.onchange = () => {
  completed.clear();
  run.disabled = false;
  run.textContent = 'Download all';
  $('#queue').replaceChildren();
};
run.onclick = async () => {
  const urls = [...new Set(links.value.trim().split(/\s+/).filter(Boolean))];
  const queue = $('#queue');
  if (!urls.length || urls.length > 10) {
    queue.textContent = 'Enter between 1 and 10 links.';
    return;
  }
  const controller = new AbortController();
  const {signal} = controller;
  panel.oncancel = event => { event.preventDefault(); controller.abort(); };
  panel.querySelector('form button').disabled = run.disabled = links.disabled = batchKind.disabled = true;
  const toggle = $('#pause-queue');
  let waiting, resume;
  toggle.hidden = false;
  toggle.textContent = 'Pause after current';
  toggle.onclick = () => {
    if (waiting) {
      resume();
      waiting = null;
      toggle.textContent = 'Pause after current';
    } else {
      waiting = new Promise(resolve => { resume = resolve; });
      toggle.textContent = 'Resume queue';
    }
  };
  signal.addEventListener('abort', () => resume?.(),{once:true});
  $('#stop').hidden = false;
  $('#stop').onclick = () => controller.abort();
  queue.replaceChildren();
  try {
    for (const url of urls) {
      const item = document.createElement('li');
      queue.append(item);
      if (completed.has(url)) { item.textContent = 'Already saved'; continue; }
      if (waiting && !signal.aborted) {
        item.textContent = 'Paused · waiting to start';
        await waiting;
      }
      if (signal.aborted) { item.textContent = 'Skipped'; continue; }
      item.textContent = 'Checking link…';
      try {
        const info = await post('/api/info',{url},signal);
        const option = info.options.find(o => o.kind === batchKind.value);
        if (!option) throw new Error('Format unavailable');
        item.textContent = 'Saving ' + info.title;
        const result = await post('/api/download',{viewId:info.viewId,optionId:option.id},signal);
        store('recent',[result.fileName,...read('recent',[])].slice(0,10));
        item.textContent = 'Saved · ' + result.fileName;
        completed.add(url);
      } catch (error) {
        item.textContent = signal.aborted ? 'Canceled' : error instanceof TypeError ? 'Start the local helper.' : error.message;
      }
    }
  } finally {
    toggle.hidden = $('#stop').hidden = true;
    panel.oncancel = null;
    panel.querySelector('form button').disabled = run.disabled = links.disabled = batchKind.disabled = false;
    run.textContent = completed.size === urls.length ? 'All saved' : 'Retry unfinished';
    run.disabled = completed.size === urls.length;
  }
};

// A short, optional bubble pop. Only activate audio after a gesture.
let audioContext;
const sound = $('#sound');
function setSound(enabled) {
  sound.ariaPressed = String(enabled);
  sound.textContent = enabled ? 'Sounds on' : 'Sounds off';
}
setSound(read('sounds',false));
function bubble() {
  if (sound.ariaPressed !== 'true' || audioContext?.state !== 'running') return;
  const pop = audioContext.createOscillator(), volume = audioContext.createGain();
  const now = audioContext.currentTime;
  pop.frequency.setValueAtTime(380,now);
  pop.frequency.exponentialRampToValueAtTime(920,now+.09);
  volume.gain.setValueAtTime(.055,now);
  volume.gain.exponentialRampToValueAtTime(.0001,now+.12);
  pop.connect(volume).connect(audioContext.destination);
  pop.start();
  pop.stop(now+.13);
}
function activateAudio() {
  if (!window.AudioContext || sound.ariaPressed !== 'true') return;
  audioContext ??= new AudioContext();
  if (audioContext.state === 'suspended') audioContext.resume().catch(()=>{});
}
sound.onclick = () => {
  setSound(sound.ariaPressed !== 'true');
  store('sounds',sound.ariaPressed === 'true');
  activateAudio();
  bubble();
};
document.addEventListener('pointerdown',activateAudio);
document.addEventListener('keydown',event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat ||
      event.target.matches('input,textarea,select') || document.querySelector('dialog[open]') || !results.hidden) return;
  const action = {'/':'download-mode',g:'studio-link',c:'choose'}[event.key.toLowerCase()];
  if (action) { event.preventDefault(); $('#'+action).click(); }
});
window.addEventListener('beforeinstallprompt',event => {
  event.preventDefault();
  const button = $('#install');
  button.hidden = false;
  button.onclick = () => {button.hidden = true; event.prompt();};
});
