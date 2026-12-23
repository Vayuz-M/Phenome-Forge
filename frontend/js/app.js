/* Practice page: choose a sentence, record it, show how each word came across. */

const API_BASE = '';          // same origin
const MAX_SECONDS = 60;
const $ = id => document.getElementById(id);

let sentences = [];
let current = '';
let recorder = null;
let chunks = [];
let stream = null;
let audioCtx = null;
let analyser = null;
let timer = null;
let frame = null;
let recordingUrl = null;
const attempts = [];

/* ── State ───────────────────────────────────────────────────────────────── */
// idle → recording → working → idle
function setState(state, message) {
  $('stage').dataset.state = state;
  $('status').textContent = message;
  $('clock').textContent = '';
  $('micBtn').disabled = state === 'working';
  $('micBtn').setAttribute('aria-label', state === 'recording' ? 'Stop and score' : 'Start recording');
  // The sentence must not change under a recording that is being scored.
  document.querySelectorAll('.lockable, #sentences button, #sets button')
    .forEach(el => { el.disabled = state !== 'idle'; });
}

/* ── Sentences ───────────────────────────────────────────────────────────── */
let everyday = [
  'Speech therapy helps people improve communication.',
  'The quick brown fox jumps over the lazy dog.',
  'She sells seashells by the seashore.',
];

async function init() {
  try {
    const res = await fetch(`${API_BASE}/api/reference-sentences`);
    if (res.ok) everyday = (await res.json()).sentences;
  } catch { /* offline: keep the built-in sentences */ }

  const level = window.PF.getStats().level;
  const open = LESSONS.filter(l => l.minLevel <= level);
  $('sets').innerHTML = [{ id: '', title: 'Everyday' }, ...open]
    .map(l => `<button class="chip" data-set="${l.id}">${l.title}</button>`).join('');
  $('sets').addEventListener('click', e => {
    const chip = e.target.closest('[data-set]');
    if (chip) chooseSet(chip.dataset.set);
  });

  const asked = new URLSearchParams(location.search).get('lesson');
  chooseSet(open.some(l => l.id === asked) ? asked : '');
}

function chooseSet(id) {
  sentences = LESSONS.find(l => l.id === id)?.sentences || everyday;
  document.querySelectorAll('[data-set]').forEach(c =>
    c.setAttribute('aria-pressed', c.dataset.set === id));
  $('sentences').innerHTML = '';
  sentences.forEach(text => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.addEventListener('click', () => { choose(text); $('stage').scrollIntoView(); });
    li.append(btn);
    $('sentences').append(li);
  });
  choose(sentences[0]);
}

function choose(text) {
  current = text;
  $('sentence').textContent = text;
  $('sentence').classList.toggle('long', text.length > 90);
  $('key').hidden = true;
  $('result').hidden = true;
  document.querySelectorAll('#sentences button').forEach(b =>
    b.setAttribute('aria-current', b.textContent === text));
  setState('idle', 'Tap the microphone and say it');
}

$('nextBtn').addEventListener('click', nextSentence);
$('nextBtn2').addEventListener('click', () => { nextSentence(); $('stage').scrollIntoView(); });
function nextSentence() {
  choose(sentences[(sentences.indexOf(current) + 1) % sentences.length]);
}

$('ownForm').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('ownText').value.trim().replace(/\s+/g, ' ');
  if (!/[a-z]/i.test(text)) { showToast('Type an English sentence first.', 'error'); return; }
  choose(text);
  $('stage').scrollIntoView();
});

/* ── Listen ──────────────────────────────────────────────────────────────── */
if (!('speechSynthesis' in window)) $('listenBtn').hidden = true;
$('listenBtn').addEventListener('click', () => {
  speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(current);
  speech.lang = 'en-US';
  speech.rate = 0.9;
  speechSynthesis.speak(speech);
});

/* ── Recording ───────────────────────────────────────────────────────────── */
$('micBtn').addEventListener('click', () => {
  if (recorder?.state === 'recording') stopRecording(); else startRecording();
});

async function startRecording() {
  if ($('stage').dataset.state !== 'idle') return;
  window.speechSynthesis?.cancel();
  setState('working', 'Waiting for your microphone…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    setState('idle', 'Tap the microphone and say it');
    showToast('The microphone is blocked. Allow it in your browser settings, then try again.', 'error');
    return;
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  audioCtx.createMediaStreamSource(stream).connect(analyser);

  // Safari records audio/mp4; if nothing matches, let the browser choose.
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
    .find(t => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
  chunks = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = score;
  recorder.start(100);

  $('sentence').textContent = current;
  $('key').hidden = true;
  $('result').hidden = true;
  setState('recording', 'Listening. Tap to stop');
  const started = Date.now();
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $('clock').textContent = s + 's';
    if (s >= MAX_SECONDS) stopRecording();
  }, 250);
  levels = [];
  drawWave();
}

function stopRecording() {
  if (recorder?.state !== 'recording') return;
  clearInterval(timer);
  cancelAnimationFrame(frame);
  recorder.stop();
  stream.getTracks().forEach(t => t.stop());
  audioCtx.close();
}

/* ── Waveform: loudness over time, newest on the right ───────────────────── */
let levels = [];
function drawWave() {
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  levels.push(Math.max(...data.map(v => Math.abs(v - 128))) / 128);
  paintWave();
  frame = requestAnimationFrame(drawWave);
}
function paintWave() {
  const canvas = $('wave');
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.fillStyle = getComputedStyle(canvas).color;
  const count = Math.floor(w / 8);
  const shown = levels.slice(-count);
  for (let i = 0; i < count; i++) {
    const level = shown[i - (count - shown.length)] || 0;
    const bar = Math.max(4, Math.min(1, level * 1.8) * h);
    ctx.fillRect(i * 8 + 2, (h - bar) / 2, 4, bar);
  }
}
window.addEventListener('resize', paintWave);
window.addEventListener('themechange', paintWave);

/* ── Scoring ─────────────────────────────────────────────────────────────── */
async function post(path, fields) {
  const body = new FormData();
  Object.entries(fields).forEach(([key, value]) => body.append(key, ...[value].flat()));
  const res = await fetch(API_BASE + path, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 429) throw new Error('Too many attempts at once. Wait a minute, then try again.');
  throw new Error(typeof data.detail === 'string' ? data.detail : 'Scoring failed. Please try again.');
}

async function score() {
  const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
  if (!blob.size) { setState('idle', 'Nothing was recorded. Tap to try again'); return; }
  if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  recordingUrl = URL.createObjectURL(blob);

  setState('working', 'Scoring your recording…');
  const started = Date.now();
  const wait = setInterval(() => {
    const s = Math.round((Date.now() - started) / 1000);
    $('clock').textContent = s + 's';
    if (s === 8) $('status').textContent = 'Still scoring. This can take up to a minute';
  }, 1000);

  try {
    const { session_id } = await post('/api/record-audio', { audio: [blob, 'recording.webm'] });
    const result = await post('/api/analyze-pronunciation', { session_id, reference: current });
    clearInterval(wait);
    showResult(result);
  } catch (e) {
    clearInterval(wait);
    const offline = e instanceof TypeError;
    setState('idle', 'That attempt was not scored. Tap to try again');
    showToast(offline ? 'Could not reach the server. Check your connection and try again.' : e.message, 'error');
  }
}

/* ── Result ──────────────────────────────────────────────────────────────── */
// The server compares lowercase words; show them as written in the sentence.
function markSentence(diff) {
  const written = current.split(/\s+/).filter(w => /[\w]/.test(w));
  return diff.map(d => {
    const text = d.status === 'extra' ? d.word : written.shift() || d.word;
    const meaning = { correct: '', missed: ' (missed)', extra: ' (extra)' }[d.status];
    return `<span class="w ${d.status}">${escapeHtml(text)}<span class="sr">${meaning}</span></span>`;
  }).join(' ');
}

function coachHtml(text) {
  const names = { SUMMARY: 'Overall', STRENGTHS: 'What worked', IMPROVEMENTS: 'What to work on', 'PRACTICE TIP': 'Try this' };
  const parts = String(text || '').replace(/\*\*/g, '').split(/(SUMMARY|STRENGTHS|IMPROVEMENTS|PRACTICE TIP):/);
  const block = body => {
    const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
    const isItem = l => /^([•\-*✅❌]|\d+\.)\s*/u.test(l);
    const clean = l => escapeHtml(l.replace(/^([•\-*✅❌]|\d+\.)\s*/u, ''));
    const items = lines.filter(isItem), rest = lines.filter(l => !isItem(l));
    return rest.map(l => `<p>${escapeHtml(l)}</p>`).join('')
      + (items.length ? `<ul>${items.map(l => `<li>${clean(l)}</li>`).join('')}</ul>` : '');
  };
  let html = parts[0].trim() ? `<div>${block(parts[0])}</div>` : '';
  for (let i = 1; i < parts.length; i += 2) {
    html += `<div><h3>${names[parts[i]]}</h3>${block(parts[i + 1])}</div>`;
  }
  return html;
}

function verdict(n) {
  if (n >= 90) return 'Lovely. That was very clear.';
  if (n >= 75) return 'Nicely done. Just a few words to polish.';
  if (n >= 55) return 'Good start. Have a look at the marked words.';
  return 'Keep going. Try it again a little slower.';
}

function showResult({ scores, spoken_text, word_diff, feedback }) {
  setState('idle', 'Tap to say it again');
  if (word_diff?.length) $('sentence').innerHTML = markSentence(word_diff);
  $('key').hidden = !word_diff?.length;

  $('scoreNum').textContent = scores.total;
  $('verdict').textContent = verdict(scores.total);
  $('result').hidden = false;
  for (const name of ['accuracy', 'fluency', 'completeness']) {
    $(name).textContent = scores[name];
    $(name + 'Bar').style.width = '0';
    requestAnimationFrame(() => requestAnimationFrame(() => { $(name + 'Bar').style.width = scores[name] + '%'; }));
  }
  $('heard').textContent = spoken_text || 'No speech was recognised.';
  $('coach').innerHTML = coachHtml(feedback);
  $('playback').src = recordingUrl;

  const { earned } = window.PF.awardXP(scores.total, word_diff);
  attempts.push(scores.total);
  $('xp').textContent = `+${earned} XP`;
  $('session').textContent = attempts.length > 1
    ? `This visit: ${attempts.slice(-8).join(', ')}` : '';
  $('result').scrollIntoView({ block: 'nearest' });
}

$('againBtn').addEventListener('click', () => { $('stage').scrollIntoView(); startRecording(); });

paintWave();
init();
