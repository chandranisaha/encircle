const { render: md, wire, esc } = window.Markdown;
const $ = (id) => document.getElementById(id);
const DEFAULT_SHORTCUT = 'Control+Q';
const TITLES = { home: 'Home', history: 'History', settings: 'Settings' };

let data = { stats: null, list: [], settings: null };
let tab = new URLSearchParams(location.search).get('tab') || 'home';
let filter = 'all';
let selected = null;
let form = {};
let recording = false;
let toastTimer = null;

const pretty = (s) => s.replace('CommandOrControl', 'Ctrl').replace('Control', 'Ctrl').replace('Command', 'Cmd').split('+');
function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ts).toLocaleDateString();
}
function dayName(ts) {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const then = new Date(ts).setHours(0, 0, 0, 0);
  const back = Math.round((midnight - then) / 86400000);
  if (back === 0) return 'Today';
  if (back === 1) return 'Yesterday';
  if (back > 1 && back < 7) return new Date(ts).toLocaleDateString(undefined, { weekday: 'long' });
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}
const fmtMs = (ms) => (ms == null ? '–' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const snippet = (t) => String(t || '').replace(/```[\s\S]*?```/g, '[code]').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '').replace(/[#*_`>$]/g, '').replace(/\s+/g, ' ').trim();

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

// ---------- navigation ----------

function show(next) {
  tab = TITLES[next] ? next : 'home';
  for (const b of $('nav').children) {
    b.classList.toggle('active', b.dataset.tab === tab);
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  for (const k of Object.keys(TITLES)) $(`page-${k}`).hidden = k !== tab;
  $('pageTitle').textContent = TITLES[tab];
  renderSub();
  if (tab === 'home' && data.stats) renderChart(data.stats.days);
}
function renderSub() {
  const n = data.list.length;
  const count = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  $('pageSub').textContent = {
    home: n ? `${count(data.stats.week, 'capture')} in the last 7 days, ${n} in all` : 'Nothing captured yet',
    history: n ? `${count(n, 'capture')}, ${data.list.filter((e) => e.favorite).length} starred` : 'Nothing captured yet',
    settings: 'Changes apply when you save them',
  }[tab];
}
$('nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.tab); });
document.addEventListener('click', (e) => { const g = e.target.closest('[data-goto]'); if (g) show(g.dataset.goto); });
$('minBtn').addEventListener('click', () => window.encircle.send('dash:minimize'));
$('closeBtn').addEventListener('click', () => window.encircle.send('dash:close'));
for (const id of ['captureNow', 'firstCapture']) $(id).addEventListener('click', () => window.encircle.send('dash:capture'));

// ---------- connection ----------

function connState(s) {
  if (s.backend === 'api') return s.hasKey ? ['ok', 'Using your API key'] : ['bad', 'No API key saved'];
  if (!s.claudeFound) return ['bad', 'Claude Code not found'];
  return s.claudeLoggedIn ? ['ok', 'Connected to your Claude account'] : ['bad', 'Not signed in to Claude'];
}
function paintConn(el, s) {
  const [cls, txt] = connState(s);
  el.className = `conn ${cls}`;
  el.querySelector('.txt').textContent = txt;
}

// ---------- home ----------

// The hand-drawn loop. It stretches to fit the picture it goes around.
const LOOP = '<svg aria-hidden="true" viewBox="0 0 160 100" preserveAspectRatio="none"><path class="loop" pathLength="1" d="M104 5C62 -1 5 8 3 47C1 88 48 98 88 96C136 94 159 76 157 46C155 14 112 1 66 7"/></svg>';
const keyCaps = (s) => `<kbd>${pretty(s).map(esc).join('</kbd> <kbd>')}</kbd>`;
let latestId = null;
const ART = document.querySelector('#first .art').outerHTML;

function renderLatest(e) {
  const shape = Math.min(2.3, Math.max(1.3, (e.width / e.height) || 1.6));
  $('latest').innerHTML = `${ART}
    <button class="pick" style="aspect-ratio:${shape}" data-open="${e.id}" aria-label="Open your latest capture"><span class="shot" style="background-image:url('${e.thumb}')"></span>${LOOP}</button>
    <div>
      <h2>${esc(e.question)}</h2>
      <p>${esc(snippet(e.answer)) || 'No answer was saved.'}</p>
      <span class="when">${ago(e.ts)}, answered by ${e.model === 'smart' ? 'Smart' : 'Fast'}</span>
      <div class="acts"><button class="btn primary" data-reopen="${e.id}">Continue</button><button class="btn" data-open="${e.id}">Read it all</button></div>
    </div>`;
  // The list only carries small previews; swap in the full picture when it arrives.
  window.encircle.invoke('dash:entry', e.id).then((full) => {
    const shot = $('latest').querySelector('.shot');
    if (full?.image && latestId === e.id && shot) shot.style.backgroundImage = `url('${full.image}')`;
  });
}

function renderHome() {
  const st = data.stats;
  renderSub();
  $('split').firstElementChild.style.flexGrow = st.fast;
  $('split').lastElementChild.style.flexGrow = st.smart;
  $('stFollow').textContent = st.followups;
  $('stFirst').textContent = fmtMs(st.medianFirstMs);
  $('stFast').textContent = st.fast;
  $('stSmart').textContent = st.smart;
  const [latest] = data.list;
  const recent = data.list.slice(1, 9);
  $('first').hidden = !!latest;
  $('latest').hidden = !latest;
  $('activity').hidden = !latest;
  $('recentWrap').hidden = !recent.length;
  $('firstKeys').innerHTML = keyCaps(data.settings.shortcut);
  renderChart(st.days);
  if (latest && (latest.id !== latestId || latest.answer !== $('latest').dataset.answer)) {
    latestId = latest.id;
    $('latest').dataset.answer = latest.answer;
    renderLatest(latest);
  }
  $('recent').innerHTML = recent.map((e) => `
    <button class="frame" data-open="${e.id}" title="${esc(e.question)}">
      <span class="shot" style="background-image:url('${e.thumb}')">${LOOP}</span>
      <span class="cap"><span class="qq">${esc(e.question)}</span><span class="when"><span>${ago(e.ts)}</span><span>${e.model === 'smart' ? 'Smart' : 'Fast'}</span></span></span>
    </button>`).join('');
}

function renderChart(days) {
  const el = $('chart');
  const W = el.clientWidth || 520;
  const H = el.clientHeight || 156;
  const padB = 22;
  const padT = 18;
  const max = Math.max(1, ...days.map((d) => d.count));
  const slot = W / days.length;
  const bw = Math.min(34, slot * 0.46);
  const names = days.map((d) => new Date(d.day).toLocaleDateString(undefined, { weekday: 'short' }));
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Captures per day for the last 7 days">`;
  const top = Math.ceil(max / 2) * 2;
  for (const k of [top / 2, top]) { const y = H - padB - ((H - padB - padT) * k) / top; svg += `<line class="grid" x1="0" x2="${W}" y1="${y}" y2="${y}"/>`; }
  svg += `<line class="base" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>`;
  days.forEach((d, i) => {
    const h = d.count ? Math.max(4, ((H - padB - padT) * d.count) / top) : 0;
    const x = i * slot + (slot - bw) / 2;
    const y = H - padB - h;
    const r = Math.min(4, bw / 2, h);
    const path = h ? `M${x},${H - padB} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H - padB} Z` : '';
    svg += `<rect class="hit" x="${i * slot}" y="0" width="${slot}" height="${H}" data-i="${i}"/>`;
    if (h) svg += `<path class="bar${i === days.length - 1 ? ' today' : ''}" d="${path}" data-i="${i}"/>`;
    if (d.count) svg += `<text class="val" x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">${d.count}</text>`;
    svg += `<text class="axis" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${i === days.length - 1 ? 'Today' : names[i]}</text>`;
  });
  el.innerHTML = svg + '</svg>';
  const tip = $('tip');
  el.querySelectorAll('.hit').forEach((hit) => {
    hit.addEventListener('mouseenter', () => {
      const i = Number(hit.dataset.i);
      const d = days[i];
      el.classList.add('hover');
      el.querySelectorAll('.bar').forEach((b) => b.classList.toggle('on', b.dataset.i === String(i)));
      tip.innerHTML = `${new Date(d.day).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}<br><b>${d.count}</b> capture${d.count === 1 ? '' : 's'}`;
      tip.hidden = false;
      const card = el.getBoundingClientRect();
      const parent = el.parentElement.getBoundingClientRect();
      tip.style.left = `${card.left - parent.left + i * slot + slot / 2}px`;
      tip.style.top = `${card.top - parent.top + 8}px`;
    });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; el.classList.remove('hover'); el.querySelectorAll('.bar').forEach((b) => b.classList.remove('on')); });
  });
}

// ---------- history ----------

function filtered() {
  const q = $('q').value.trim().toLowerCase();
  return data.list.filter((e) => {
    if (filter === 'fav' && !e.favorite) return false;
    if (filter === 'fast' && e.model === 'smart') return false;
    if (filter === 'smart' && e.model !== 'smart') return false;
    return !q || e.question.toLowerCase().includes(q) || e.text.toLowerCase().includes(q);
  });
}

const STAR = '<svg class="star" viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>';

function renderList() {
  const items = filtered();
  let day = '';
  $('histList').innerHTML = items.length ? items.map((e) => {
    const name = dayName(e.ts);
    const heading = name === day ? '' : `<h2 class="day">${name}</h2>`;
    day = name;
    return `${heading}
    <button class="hitem ${e.id === selected ? 'active' : ''}" data-id="${e.id}" title="${esc(e.question)}">
      <span class="th" style="background-image:url('${e.thumb}')"></span>
      <span class="tx"><span class="qq"><span>${esc(e.question)}</span>${e.favorite ? STAR : ''}</span><span class="aa">${esc(snippet(e.answer)) || 'No answer was saved'}</span></span>
    </button>`;
  }).join('')
    : `<p class="blank">${data.list.length ? 'No captures match. Try another word or choose All.' : 'Your captures will show up here.'}</p>`;
  $('navCount').textContent = data.list.length || '';
}

async function openEntry(id) {
  selected = id;
  renderList();
  const e = await window.encircle.invoke('dash:entry', id);
  if (!e) { $('histDetail').innerHTML = '<p class="blank">This capture was deleted.</p>'; return; }
  const turns = e.turns.length ? e.turns : [{ q: e.question, a: '' }];
  const time = new Date(e.ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  $('histDetail').innerHTML = `
    <h2>${esc(turns[0].q)}</h2>
    <p class="d-meta">${time}, ${e.model === 'smart' ? 'Smart (Sonnet)' : 'Fast (Haiku)'}${turns[0].firstMs != null ? `, first words in ${fmtMs(turns[0].firstMs)}` : ''}</p>
    <div class="d-actions">
      <button class="btn primary" data-act="reopen" ${e.image ? '' : 'disabled'}>Continue</button>
      <button class="btn" data-act="copy">Copy answer</button>
      <button class="btn ${e.favorite ? 'on' : ''}" data-act="fav" aria-pressed="${!!e.favorite}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>${e.favorite ? 'Starred' : 'Star'}</button>
      <button class="btn quiet danger" data-act="del">Delete</button>
    </div>
    ${e.image ? `<div class="d-stage">${ART}<img class="d-img" src="${e.image}" alt="What you captured"></div>` : '<p class="missing">The picture of this capture is missing, so it can be read but not continued.</p>'}
    ${turns.map((t, i) => `<div class="d-turn">${i ? `<h3>${esc(t.q)}</h3>` : ''}<div class="md">${md(t.a)}</div></div>`).join('')}`;
  $('histDetail').dataset.id = id;
  $('histDetail').dataset.answer = turns[turns.length - 1].a || '';
}

$('histList').addEventListener('click', (e) => { const b = e.target.closest('.hitem'); if (b) openEntry(b.dataset.id); });
async function reopen(id) { toast(await window.encircle.invoke('dash:reopen', id) ? 'Opened in an answer window' : 'The picture of this capture is missing'); }
$('page-home').addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  const again = e.target.closest('[data-reopen]');
  if (open) {
    show('history');
    openEntry(open.dataset.open).then(() => $('histList').querySelector('.active')?.scrollIntoView({ block: 'center' }));
  }
  if (again) reopen(again.dataset.reopen);
});
$('q').addEventListener('input', renderList);
$('filter').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.f;
  for (const x of $('filter').children) { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b); }
  renderList();
});
$('histDetail').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = $('histDetail').dataset.id;
  const act = b.dataset.act;
  if (act === 'reopen') reopen(id);
  if (act === 'copy') { window.encircle.send('clipboard:write', $('histDetail').dataset.answer); toast('Answer copied'); }
  if (act === 'fav') { await window.encircle.invoke('dash:favorite', id); await refresh(); openEntry(id); }
  if (act === 'del') {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.lastChild.textContent = 'Click again to delete'; return; }
    await window.encircle.invoke('dash:delete', id);
    selected = null;
    $('histDetail').innerHTML = '<p class="blank">Deleted.</p>';
    await refresh();
  }
});
wire($('histDetail'), (code) => { window.encircle.send('clipboard:write', code); toast('Code copied'); });
$('clearAll').addEventListener('click', async () => {
  const b = $('clearAll');
  if (!data.list.length) return;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = `Delete all ${data.list.length}?`; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Clear all'; }, 4000); return; }
  await window.encircle.invoke('dash:clear');
  b.dataset.armed = ''; b.textContent = 'Clear all';
  selected = null;
  $('histDetail').innerHTML = '<p class="blank">History cleared.</p>';
  await refresh();
});

// ---------- settings ----------

function setSeg(id, attr, value) { for (const b of $(id).children) { b.classList.toggle('active', b.dataset[attr] === value); b.setAttribute('aria-pressed', b.dataset[attr] === value); } }
function setSwitch(id, v) { $(id).classList.toggle('on', !!v); $(id).setAttribute('aria-checked', !!v); }
function setRange(v) {
  const pct = Math.round(v * 100);
  $('opacity').value = pct;
  $('opacity').style.setProperty('--p', `${((pct - 40) / 60) * 100}%`);
  $('opval').textContent = `${pct}%`;
}

function renderSettings() {
  const s = data.settings;
  setSeg('backend', 'backend', form.backend);
  setSeg('model', 'model', form.model);
  setSwitch('objects', form.objects);
  setSwitch('history', form.history);
  setSwitch('login', form.openAtLogin);
  setRange(form.opacity);
  $('shortcut').textContent = recording ? 'Press keys...' : pretty(form.shortcut).join(' + ');
  $('shortcut').classList.toggle('rec', recording);
  const isApi = form.backend === 'api';
  $('connRow').hidden = isApi;
  $('keyRow').hidden = !isApi;
  paintConn($('setConn'), { ...s, backend: form.backend });
  $('clearkey').hidden = !s.hasKey || s.keyFromEnv;
  $('signin').hidden = isApi || !s.claudeFound || s.claudeLoggedIn;
  $('connNote').className = 'note';
  $('connNote').textContent = isApi
    ? (s.hasKey ? (s.keyFromEnv ? 'Using ANTHROPIC_API_KEY from the environment.' : 'A key is saved, encrypted, on this computer. Paste a new one to replace it.') : 'Billed per question to your Anthropic Console account. The key is stored encrypted on this computer.')
    : 'Uses your Claude subscription through Claude Code, with its tools and file access switched off.';
  const dirty = isDirty();
  $('saveBtn').disabled = !dirty;
  if (!$('status').classList.contains('bad')) $('status').textContent = dirty ? 'You have unsaved changes.' : '';
  $('key').placeholder = s.hasKey ? 'Saved. Paste to replace.' : 'sk-ant-...';
}

const savedForm = (s) => ({ backend: s.backend, model: s.model, objects: s.objects, history: s.history, openAtLogin: s.openAtLogin, opacity: s.opacity, shortcut: s.shortcut });
function isDirty() {
  if ($('key').value.trim()) return true;
  return !!data.settings && Object.entries(savedForm(data.settings)).some(([k, v]) => form[k] !== v);
}

// While a new shortcut is being recorded the current one is switched off, so pressing it cannot start a capture.
function setRecording(on) {
  if (recording !== on) window.encircle.send('settings:recording', on);
  recording = on;
  renderSettings();
}

function toAccelerator(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.metaKey) mods.push(data.settings.platform === 'darwin' ? 'Command' : 'Super');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  let key = null;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
  else if (e.code === 'Space') key = 'Space';
  if (!key || !mods.some((m) => m !== 'Shift')) return null;
  return [...mods, key].join('+');
}

$('backend').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { form.backend = b.dataset.backend; renderSettings(); } });
$('model').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { form.model = b.dataset.model; renderSettings(); } });
for (const [id, k] of [['objects', 'objects'], ['history', 'history'], ['login', 'openAtLogin']]) {
  $(id).addEventListener('click', () => { form[k] = !form[k]; renderSettings(); });
}
$('opacity').addEventListener('input', () => { form.opacity = Number($('opacity').value) / 100; renderSettings(); });
$('key').addEventListener('input', renderSettings);
$('clearkey').addEventListener('click', async () => {
  const res = await window.encircle.invoke('settings:save', { clearKey: true });
  toast(res.ok ? 'API key removed' : res.error);
  await refresh();
});
$('shortcut').addEventListener('click', () => setRecording(true));
$('shortcut').addEventListener('blur', () => setRecording(false));
$('resetkey').addEventListener('click', () => { form.shortcut = DEFAULT_SHORTCUT; renderSettings(); });
$('getkey').addEventListener('click', () => window.encircle.send('open:console'));
$('signin').addEventListener('click', () => {
  window.encircle.send('claude:login');
  $('setConn').querySelector('.txt').textContent = 'Finish signing in in the window that opened...';
  let tries = 0;
  const poll = setInterval(async () => {
    const s = await window.encircle.invoke('settings:get');
    if (s.claudeLoggedIn || ++tries > 60) { clearInterval(poll); data.settings = s; renderSettings(); paintConn($('sideConn'), s); }
  }, 3000);
});
$('test').addEventListener('click', async () => {
  $('connNote').textContent = 'Testing...';
  const res = await window.encircle.invoke('settings:test-key', $('key').value.trim());
  $('connNote').textContent = res.ok ? 'Key works.' : res.error;
  $('connNote').className = `note ${res.ok ? 'ok' : 'bad'}`;
});
$('saveBtn').addEventListener('click', async () => {
  const res = await window.encircle.invoke('settings:save', { ...form, apiKey: $('key').value.trim() });
  const st = $('status');
  if (res.ok) {
    $('key').value = '';
    await refresh({ keepForm: false });
    st.textContent = 'Saved.'; st.className = 'status';
  } else { st.textContent = res.error; st.className = 'status bad'; }
  if (!res.ok) setTimeout(() => { st.className = 'status'; renderSettings(); }, 6000);
});

window.addEventListener('keydown', (e) => {
  if (recording) {
    e.preventDefault();
    if (e.key === 'Escape') { setRecording(false); return; }
    const acc = toAccelerator(e);
    if (acc) { form.shortcut = acc; setRecording(false); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); show('history'); $('q').focus(); }
});

// ---------- data ----------

async function refresh({ keepForm = isDirty() } = {}) {
  data = await window.encircle.invoke('dash:data');
  const s = data.settings;
  if (!keepForm) form = savedForm(s);
  $('sideKey').textContent = pretty(s.shortcut).join(' ');
  paintConn($('sideConn'), s);
  renderHome();
  renderList();
  renderSettings();
}

window.encircle.on('dash:tab', show);
window.encircle.on('dash:changed', async (id) => {
  await refresh();
  if (!selected || id !== selected) return;
  const top = $('histDetail').scrollTop;
  await openEntry(selected);
  $('histDetail').scrollTop = top;
});
window.addEventListener('resize', () => data.stats && renderChart(data.stats.days));

show(tab);
refresh();
