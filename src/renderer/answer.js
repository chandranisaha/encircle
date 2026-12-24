const { render: renderMarkdown, wire, esc } = window.Markdown;

const params = new URLSearchParams(location.search);
const frozen = params.get('glass') !== 'native';
if (frozen) document.body.classList.add('frozen');

const $ = (id) => document.getElementById(id);
const backdropEl = $('backdrop');
const log = $('log');
const scroller = $('scroll');
const follow = $('follow');
const go = $('go');
const pinBtn = $('pin');
const menu = $('menu');
const attachEl = $('attach');
const MAX_ATTACH = 4;
let attachments = [];
const opacity = $('opacity');
const toastEl = $('toast');
const modelEl = $('model');
const BRIEF_LABEL = 'Summary in 1-2 lines';

let backdrop = null;
let turns = [];
let current = null;
let busy = false;
let pinned = false;
let model = 'fast';
let image = null;
let renderQueued = false;
let idleTimer = null;
let faded = false;
let inside = false;
let toastTimer = null;

function placeBackdrop(win) {
  if (!frozen) return;
  const ok = !!(backdrop && win);
  document.body.classList.toggle('no-backdrop', !ok);
  if (!ok) { backdropEl.style.backgroundImage = 'none'; return; }
  const pad = 80;
  backdropEl.style.backgroundSize = `${backdrop.bounds.width}px ${backdrop.bounds.height}px`;
  backdropEl.style.backgroundPosition = `${backdrop.bounds.x - win.x + pad}px ${backdrop.bounds.y - win.y + pad}px`;
}

// The violet question block stops at the scrollbar. This strip carries it to the window edge.
function moveStrip() {
  const lead = log.querySelector('.lead .q');
  $('strip').style.height = `${Math.max(0, (lead ? lead.offsetHeight : 0) - scroller.scrollTop)}px`;
}
scroller.addEventListener('scroll', moveStrip);
new ResizeObserver(moveStrip).observe(log);

const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;

function paint(turn, { cursor = false } = {}) {
  const stick = nearBottom();
  if (turn.error) {
    turn.answerEl.innerHTML = turn.text ? renderMarkdown(turn.text) : '';
    const box = document.createElement('div');
    box.className = 'err';
    box.innerHTML = `<span>${esc(turn.error.message)}</span>`;
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = turn.error.needsKey ? 'Open settings' : turn.error.needsLogin ? 'Sign in' : 'Retry';
    btn.addEventListener('click', () => {
      if (turn.error.needsKey) window.encircle.send('settings:open');
      else if (turn.error.needsLogin) { window.encircle.send('claude:login'); btn.textContent = 'Retry'; turn.error.needsLogin = false; }
      else retry(turn);
    });
    box.appendChild(btn);
    turn.answerEl.appendChild(box);
  } else if (!turn.text) {
    turn.answerEl.innerHTML = '<div class="thinking"><svg aria-hidden="true" class="ring" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-dasharray="46.5 10"/><circle cx="12" cy="12" r="3"/></svg>Looking at it</div>';
  } else {
    turn.answerEl.innerHTML = renderMarkdown(turn.text);
    if (cursor) {
      const last = turn.answerEl.lastElementChild;
      const target = last && /^(P|LI|H\d)$/.test(last.tagName) ? last : (last?.querySelector('li:last-child') || null);
      if (target) target.classList.add('cursor');
    }
  }
  turn.metaEl.textContent = turn.meta || '';
  const done = !!turn.text && !turn.error && !(busy && turn === current);
  turn.copyBtn.hidden = !done;
  turn.shortBtn.hidden = !done || turn.brief || turn !== turns[turns.length - 1];
  for (const t of turns) t.el.classList.toggle('last', t === turns[turns.length - 1]);
  if (stick) scroller.scrollTop = scroller.scrollHeight;
}

const ART = '<svg aria-hidden="true" class="art" viewBox="0 0 400 400"><path d="M262 38C150 8 34 74 28 196C22 322 128 384 226 372C336 358 384 270 370 178C356 88 262 26 168 56"/><path d="M244 92C160 72 84 122 82 204C80 286 150 326 218 318C290 310 324 250 314 188C304 126 240 82 176 104"/><path d="M226 148C178 136 138 164 138 206C138 250 176 270 212 264C250 258 266 226 260 194C254 162 222 142 190 152"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
const ICON_SHORT = '<svg viewBox="0 0 24 24"><path d="M5 9h14M5 15h8"/></svg>';

function queuePaint() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; if (current) paint(current, { cursor: busy }); });
}

function addTurn(question, { brief = false, images = [], text = '', meta = '' } = {}) {
  const el = document.createElement('section');
  el.className = brief ? 'turn brief' : 'turn';
  const q = document.createElement('div');
  q.className = 'q';
  if (images.length) {
    const wrap = document.createElement('div');
    wrap.className = 'imgs';
    for (const src of images) { const im = document.createElement('img'); im.src = src; wrap.appendChild(im); }
    q.appendChild(wrap);
  }
  const span = document.createElement('span');
  span.textContent = question;
  q.appendChild(span);
  const a = document.createElement('div');
  a.className = 'md';
  const tools = document.createElement('div');
  tools.className = 'tools';
  const m = document.createElement('span');
  m.className = 'meta';
  const copyBtn = document.createElement('button');
  copyBtn.innerHTML = `${ICON_COPY}Copy`;
  copyBtn.title = 'Copy this answer';
  const shortBtn = document.createElement('button');
  shortBtn.innerHTML = `${ICON_SHORT}Shorten`;
  shortBtn.title = 'Shorten this answer to one or two lines (Ctrl+B)';
  tools.append(m, copyBtn, shortBtn);
  el.append(q, a, tools);
  if (!log.children.length) { el.classList.add('lead'); q.classList.add('on-stage'); q.insertAdjacentHTML('beforeend', ART); }
  log.appendChild(el);
  const turn = { question, text, error: null, el, answerEl: a, metaEl: m, meta, brief, copyBtn, shortBtn };
  copyBtn.addEventListener('click', () => { if (turn.text) copyText(turn.text, 'Answer copied'); });
  shortBtn.addEventListener('click', brief ? () => {} : () => shorten());
  turns.push(turn);
  current = turn;
  paint(turn);
  scroller.scrollTop = scroller.scrollHeight;
  return turn;
}

function setBusy(v) {
  busy = v;
  go.classList.toggle('busy', v);
  go.title = v ? 'Stop' : 'Send (Enter)';
  if (v) wake(); else armIdle();
}

function retry(turn) {
  turn.error = null;
  turn.text = '';
  paint(turn);
  window.encircle.send('answer:retry');
}

function sendFollowUp() {
  const typed = follow.value.trim();
  const images = attachments.slice();
  if ((!typed && !images.length) || busy) return;
  const q = typed || (images.length > 1 ? 'What about these?' : 'What about this?');
  follow.value = '';
  attachments = [];
  renderAttachments();
  addTurn(q, { images });
  window.encircle.send('answer:followup', { text: q, images });
}

function shorten() {
  if (busy || !lastAnswer()) return;
  addTurn(BRIEF_LABEL, { brief: true });
  window.encircle.send('answer:brief');
}

// ---------- pasted and dropped screenshots ----------

function renderAttachments() {
  attachEl.innerHTML = '';
  attachEl.hidden = !attachments.length;
  attachments.forEach((src, i) => {
    const chip = document.createElement('div');
    chip.className = 'chip-img';
    chip.innerHTML = `<img src="${src}" alt=""><button title="Remove" aria-label="Remove image"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    chip.querySelector('button').addEventListener('click', () => { attachments.splice(i, 1); renderAttachments(); follow.focus(); });
    attachEl.appendChild(chip);
  });
}

function shrink(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 1500 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k));
      c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const cx = c.getContext('2d');
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/png'));
    };
    im.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    im.src = url;
  });
}

async function addImages(files) {
  const imgs = [...files].filter((f) => f && /^image\//.test(f.type));
  if (!imgs.length) return false;
  for (const f of imgs) {
    if (attachments.length >= MAX_ATTACH) { toast(`Up to ${MAX_ATTACH} images per message`); break; }
    const data = await shrink(f);
    if (data) attachments.push(data);
  }
  renderAttachments();
  follow.focus();
  return true;
}

window.addEventListener('paste', async (e) => {
  const files = [...(e.clipboardData?.items || [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile());
  if (files.some((f) => f && /^image\//.test(f.type))) { e.preventDefault(); await addImages(files); }
});
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  await addImages(e.dataTransfer.files);
});

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1400);
}

function copyText(text, msg = 'Copied') { window.encircle.send('clipboard:write', text); toast(msg); }

function lastAnswer() {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].text && !turns[i].error) return turns[i].text;
  return '';
}

const transcript = () => turns.filter((t) => t.text).map((t) => `**Q:** ${t.question}\n\n${t.text}`).join('\n\n---\n\n');

function setPinned(v) {
  pinned = v;
  pinBtn.classList.toggle('on', v);
  document.body.classList.toggle('pinned', v);
  pinBtn.setAttribute('aria-pressed', v);
  pinBtn.title = v ? 'Unpin (Ctrl+P)' : 'Pin (Ctrl+P)';
  window.encircle.send('answer:pin', v);
  toast(v ? 'Pinned: stays on top, never fades, new captures open beside it' : 'Unpinned');
  if (v) wake(); else armIdle();
}

function setModel(m, notify) {
  model = m === 'smart' ? 'smart' : 'fast';
  modelEl.setAttribute('aria-label', `Model: ${model === 'smart' ? 'Smart' : 'Fast'}. Switch.`);
  modelEl.classList.toggle('smart', model === 'smart');
  modelEl.title = `${model === 'smart' ? 'Smart (Sonnet)' : 'Fast (Haiku)'} for the next reply. Click to switch.`;
  if (notify) { window.encircle.send('answer:model', model); toast(model === 'smart' ? 'Next reply uses Smart (Sonnet)' : 'Next reply uses Fast (Haiku)'); }
}

function setSlider(v) {
  const pct = Math.round(v * 100);
  opacity.value = pct;
  opacity.style.setProperty('--p', `${((pct - 40) / 60) * 100}%`);
  $('opval').textContent = `${pct}%`;
}

function armIdle() {
  clearTimeout(idleTimer);
  if (pinned || busy || inside) return;
  idleTimer = setTimeout(() => {
    if (pinned || busy || !menu.hidden || (document.activeElement === follow && follow.value)) return;
    faded = true;
    window.encircle.send('answer:idle');
  }, 10000);
}

function wake() {
  if (faded) { faded = false; window.encircle.send('answer:active'); }
  armIdle();
}

const toggleMenu = (show = menu.hidden) => { menu.hidden = !show; $('more').setAttribute('aria-expanded', show); $('more').classList.toggle('on', show); };

$('brand').addEventListener('click', () => window.encircle.send('dashboard:open', 'home'));
$('close').addEventListener('click', () => window.encircle.send('answer:close'));
pinBtn.addEventListener('click', () => setPinned(!pinned));
$('more').addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
modelEl.addEventListener('click', () => setModel(model === 'smart' ? 'fast' : 'smart', true));
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) toggleMenu(false); });

menu.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  toggleMenu(false);
  const act = b.dataset.act;
  if (act === 'capture') window.encircle.send('answer:capture');
  if (act === 'dashboard') window.encircle.send('dashboard:open', 'home');
  if (act === 'copyall') { const md = transcript(); if (md) copyText(md, 'Conversation copied'); }
  if (act === 'save') {
    const md = transcript();
    if (!md) return;
    const res = await window.encircle.invoke('answer:save', md);
    if (res?.ok) toast('Saved note');
    else if (res?.error) toast(res.error);
  }
});

opacity.addEventListener('input', () => {
  const v = Number(opacity.value) / 100;
  setSlider(v);
  window.encircle.send('answer:opacity', v);
});
go.addEventListener('click', () => (busy ? window.encircle.send('answer:stop') : sendFollowUp()));
follow.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendFollowUp(); } });

wire(log, (code) => copyText(code, 'Code copied'));

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') { e.preventDefault(); if (!menu.hidden) toggleMenu(false); else window.encircle.send('answer:close'); return; }
  if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); setPinned(!pinned); return; }
  if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); shorten(); return; }
  if (mod && e.key.toLowerCase() === 'c') {
    const selected = String(window.getSelection() || '');
    const inField = document.activeElement === follow && follow.selectionStart !== follow.selectionEnd;
    if (!selected && !inField) { e.preventDefault(); const t = lastAnswer(); if (t) copyText(t, 'Answer copied'); }
  }
});

['mousemove', 'mousedown', 'keydown', 'wheel'].forEach((ev) => window.addEventListener(ev, wake, { passive: true }));
// Never fade while the pointer rests on the window: someone is probably reading.
document.documentElement.addEventListener('mouseenter', () => { inside = true; wake(); });
document.documentElement.addEventListener('mouseleave', () => { inside = false; armIdle(); });
window.addEventListener('mousemove', () => { inside = true; }, { passive: true });

const fmtMs = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const metaText = (m, firstMs) => `${m === 'smart' ? 'Smart' : 'Fast'}, first words in ${fmtMs(firstMs)}`;

window.encircle.on('answer:open', (data) => {
  log.innerHTML = '';
  turns = [];
  current = null;
  faded = false;
  inside = false;
  attachments = [];
  renderAttachments();
  pinned = false;
  pinBtn.classList.remove('on');
  document.body.classList.remove('pinned');
  toggleMenu(false);
  image = data.image;
  setModel(data.model, false);
  setSlider(data.opacity);
  backdrop = data.backdrop;
  backdropEl.style.backgroundImage = backdrop ? `url("${backdrop.image}")` : 'none';
  placeBackdrop(data.bounds);
  follow.value = '';
  if (data.turns?.length) {
    data.turns.forEach((t, i) => {
      const turn = addTurn(t.q, { brief: t.q === BRIEF_LABEL, images: i === 0 ? [image] : [], text: t.a, meta: t.firstMs != null ? metaText(t.model, t.firstMs) : '' });
      paint(turn);
    });
    setBusy(false);
  } else {
    addTurn(data.question, { images: [image] });
  }
});

window.encircle.on('answer:start', () => {
  if (!current) return;
  current.text = '';
  current.error = null;
  current.meta = '';
  setBusy(true);
  paint(current);
});

window.encircle.on('answer:delta', ({ delta }) => {
  if (!current) return;
  current.text += delta;
  queuePaint();
});

window.encircle.on('answer:done', ({ firstMs, ms, model: used, truncated }) => {
  if (current) {
    current.meta = metaText(used, firstMs ?? ms) + (truncated ? '. Cut off at the length limit; ask it to continue' : '');
    paint(current);
  }
  setBusy(false);
});

window.encircle.on('answer:error', (err) => {
  if (current) {
    current.error = err;
    paint(current);
  }
  setBusy(false);
});

window.encircle.on('answer:bounds', placeBackdrop);

window.encircle.on('answer:reset', () => {
  setBusy(false);
  clearTimeout(idleTimer);
  backdrop = null;
  backdropEl.style.backgroundImage = 'none';
  log.innerHTML = '';
  turns = [];
  current = null;
});
