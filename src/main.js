const {
  app, BrowserWindow, globalShortcut, desktopCapturer, screen, ipcMain,
  Tray, Menu, nativeImage, safeStorage, clipboard, dialog, nativeTheme, Notification, shell, powerMonitor,
} = require('electron');
const path = require('path');
const fs = require('fs');
const Anthropic = require('@anthropic-ai/sdk');
const { findClaude, ClaudeCodeSession, openLogin, isLoggedIn, forgetLogin } = require('./claude-code');
const settings = require('./config');
const { Conversation } = require('./conversation');
const { copyOldData } = require('./migrate');
const uia = require('./uia');
const { createHistory } = require('./history');

const APP_ID = 'io.github.chandranisaha.encircle';
const MAX_TOKENS = 16000; // includes the model's thinking, which counts as output
const ANSWER_SIZE = { width: 460, height: 360 };
const MODELS = { fast: 'claude-haiku-5-5', smart: 'claude-sonnet-5-6' };
const SYSTEM_PROMPT = [
  'You are Encircle, a desktop assistant. The user circled a region of their screen; the image is that region.',
  'Answer the question about it directly and briefly. Lead with the answer, then the minimum explanation needed.',
  'Use Markdown. Put code in fenced blocks with a language tag. Write math in LaTeX with $...$ or $$...$$.',
  'If asked to copy or transcribe text, return only the exact text, preserving line breaks, in a fenced block when it is code.',
].join(' ');
// Tests and screenshots run against a throwaway folder, and must not touch the login item.
const testDataDir = process.env.ENCIRCLE_DATA_DIR;
if (testDataDir) app.setPath('userData', path.resolve(testDataDir));
const testScreen = testDataDir && process.env.ENCIRCLE_FAKE_SCREEN;

function logLine(msg) {
  try {
    const file = path.join(app.getPath('userData'), 'encircle.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { if (fs.statSync(file).size > 512 * 1024) fs.renameSync(file, `${file}.old`); } catch { /* new file */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* logging must never break the app */ }
}
process.on('uncaughtException', (err) => logLine(`uncaught: ${err?.stack || err}`));
process.on('unhandledRejection', (err) => logLine(`unhandled rejection: ${err?.stack || err}`));

const preload = path.join(__dirname, 'preload.js');
const configPath = () => path.join(app.getPath('userData'), 'config.json');
const nativeGlass = process.platform === 'darwin';
const panelColor = () => (nativeTheme.shouldUseDarkColors ? '#17161b' : '#ffffff');

let config = {};
let history = null;
let tray = null;
const overlays = new Map();
const answers = new Map();
let dashWin = null;
let overlayOpen = false;
const captures = new Map();
let warm = null;
let warmTimer = null;
let windowsSnapshot = Promise.resolve([]);
const elementCache = new Map();

// ---------- config ----------

function saveConfig() {
  try { settings.saveConfig(configPath(), config); } catch (err) { logLine(`settings could not be saved: ${err.message}`); }
}

function getApiKey() {
  if (config.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
    try { return safeStorage.decryptString(Buffer.from(config.apiKeyEnc, 'base64')); } catch { /* fall through */ }
  }
  return process.env.ANTHROPIC_API_KEY || '';
}

function setApiKey(key) {
  if (!key) { delete config.apiKeyEnc; return; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS keychain is not available on this system.');
  config.apiKeyEnc = safeStorage.encryptString(key).toString('base64');
}

const claudeBin = () => findClaude(config.claudePath);
const needsLogin = (msg) => /authenticat|log ?in|oauth|not logged|credential|401|unauthori/i.test(msg || '');

function applyLoginItem() {
  if (testDataDir) return;
  const args = app.isPackaged ? ['--background'] : [`"${path.resolve(__dirname, '..')}"`, '--background'];
  app.setLoginItemSettings({ openAtLogin: !!config.openAtLogin, path: process.execPath, args });
}

function makeThumb(dataUrl) {
  const img = nativeImage.createFromDataURL(dataUrl);
  const { width, height } = img.getSize();
  const k = Math.min(1, 320 / Math.max(width, height));
  const small = img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' });
  return { thumb: `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`, width, height };
}

// ---------- tray & shortcut ----------

function trayIcon() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const ring = Math.max(0, 1 - Math.abs(d - 11) / 2.2);
      const dot = Math.max(0, 1 - Math.max(0, d - 3.2));
      const a = Math.min(1, ring + dot);
      const i = (y * size + x) * 4;
      buf[i] = 247; buf[i + 1] = 106; buf[i + 2] = 124; buf[i + 3] = Math.round(a * 255);
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
}

function prettyShortcut(s) { return s.replace('CommandOrControl', 'Ctrl').replace('Control', 'Ctrl'); }

function registerShortcut({ quiet = false } = {}) {
  globalShortcut.unregisterAll();
  let ok;
  try { ok = globalShortcut.register(config.shortcut, startCapture); } catch { ok = false; }
  logLine(`shortcut ${config.shortcut} ${ok ? 'registered' : 'FAILED (taken by another app)'}`);
  if (!ok && !quiet) new Notification({ title: 'Encircle', body: `${prettyShortcut(config.shortcut)} is taken by another app. Pick another shortcut in the dashboard.` }).show();
  updateTray();
  return ok;
}

function updateTray() {
  if (!tray) return;
  tray.setToolTip(`Encircle: press ${prettyShortcut(config.shortcut)} to select and ask`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Capture now (${prettyShortcut(config.shortcut)})`, click: startCapture },
    { label: 'Open dashboard', click: () => openDashboard('home') },
    { type: 'separator' },
    { label: 'Launch at login', type: 'checkbox', checked: !!config.openAtLogin, click: (i) => { config.openAtLogin = i.checked; saveConfig(); applyLoginItem(); dashboardChanged(); } },
    { type: 'separator' },
    { label: 'Quit Encircle', click: () => app.quit() },
  ]));
}

// ---------- Claude Code warm start ----------

function wantModel(m) { return MODELS[m] || MODELS.fast; }

function newClaudeSession(bin, model) {
  return new ClaudeCodeSession({ bin, binArgs: config.claudeArgs, model, system: SYSTEM_PROMPT, cwd: path.join(app.getPath('userData'), 'claude-work') });
}

function warmUp() {
  if (config.backend === 'api') return;
  clearTimeout(warmTimer);
  warmTimer = setTimeout(dropWarm, 90000);
  const model = wantModel(config.model);
  if (warm && warm.alive() && warm.model === model) return;
  dropWarm();
  const bin = claudeBin();
  if (!bin) return;
  warm = newClaudeSession(bin, model);
  warm.start();
}

function dropWarm() {
  clearTimeout(warmTimer);
  if (warm) { warm.stop(); warm = null; }
}

function takeWarm(model) {
  if (warm && warm.alive() && warm.model === model) { const w = warm; warm = null; clearTimeout(warmTimer); return w; }
  return null;
}

// ---------- overlay ----------

function createOverlay(display) {
  const win = new BrowserWindow({
    x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
    show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, alwaysOnTop: true, fullscreenable: false, hasShadow: false, enableLargerThanScreen: true,
    backgroundColor: '#000000', roundedCorners: false, thickFrame: false,
    webPreferences: { preload, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
  return win;
}

function syncOverlays() {
  const displays = screen.getAllDisplays();
  const ids = new Set(displays.map((d) => d.id));
  for (const [id, entry] of overlays) {
    if (!ids.has(id)) { entry.win.destroy(); overlays.delete(id); }
  }
  for (const d of displays) {
    if (!overlays.has(d.id)) overlays.set(d.id, { win: createOverlay(d), display: d });
    else overlays.get(d.id).display = d;
  }
}

const readyWaiters = new Map();
function waitForReady(displayId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { readyWaiters.delete(displayId); resolve(); }, 800);
    readyWaiters.set(displayId, () => { clearTimeout(timer); readyWaiters.delete(displayId); resolve(); });
  });
}

function localRect(r, d) {
  return { x: r.x - d.bounds.x, y: r.y - d.bounds.y, width: r.width, height: r.height };
}

async function startCapture() {
  if (overlayOpen) return;
  overlayOpen = true;
  warmUp();
  elementCache.clear();
  windowsSnapshot = config.objects ? uia.windows() : Promise.resolve([]);
  try {
    syncOverlays();
    const displays = screen.getAllDisplays();
    const maxW = Math.max(...displays.map((d) => Math.round(d.bounds.width * d.scaleFactor)));
    const maxH = Math.max(...displays.map((d) => Math.round(d.bounds.height * d.scaleFactor)));
    const sources = testScreen
      ? displays.map((d) => ({ display_id: String(d.id), thumbnail: nativeImage.createFromPath(testScreen) }))
      : await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH } });
    const focusDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const pending = [];
    captures.clear();
    displays.forEach((d, i) => {
      const src = sources.find((s) => s.display_id === String(d.id)) || sources[i];
      const entry = overlays.get(d.id);
      if (!src || !entry) return;
      entry.win.setBounds(d.bounds);
      pending.push(waitForReady(d.id));
      const image = src.thumbnail.toDataURL();
      captures.set(d.id, { image, bounds: d.bounds });
      entry.win.webContents.send('overlay:open', { image, displayId: d.id, bounds: d.bounds, model: config.model, primary: d.id === focusDisplay.id });
    });
    await Promise.all(pending);
    if (!overlayOpen) return;
    for (const d of displays) {
      const entry = overlays.get(d.id);
      if (!entry) continue;
      entry.win.showInactive();
      entry.win.setBounds(d.bounds);
    }
    const target = overlays.get(focusDisplay.id);
    if (target) { target.win.show(); target.win.focus(); }
    sendObjects(displays);
  } catch (err) {
    hideOverlays();
    new Notification({ title: 'Encircle', body: `Could not capture the screen: ${err.message}` }).show();
  }
}

async function sendObjects(displays) {
  const wins = await windowsSnapshot;
  if (!overlayOpen || !wins.length) return;
  for (const d of displays) {
    const entry = overlays.get(d.id);
    if (!entry || entry.win.isDestroyed()) continue;
    const local = wins
      .filter((w) => w.x < d.bounds.x + d.bounds.width && w.x + w.width > d.bounds.x && w.y < d.bounds.y + d.bounds.height && w.y + w.height > d.bounds.y)
      .map((w) => ({ hwnd: w.hwnd, title: w.title, cls: w.cls, ...localRect(w, d) }));
    entry.win.webContents.send('overlay:objects', local);
  }
}

function hideOverlays() {
  overlayOpen = false;
  captures.clear();
  for (const { win } of overlays.values()) {
    if (!win.isDestroyed()) { win.webContents.send('overlay:reset'); win.hide(); }
  }
}

// ---------- answer windows ----------

function createAnswer() {
  const opts = {
    ...ANSWER_SIZE, minWidth: 340, minHeight: 220, show: false, frame: false,
    skipTaskbar: true, alwaysOnTop: true, resizable: true, maximizable: false, minimizable: false, fullscreenable: false,
    webPreferences: { preload },
  };
  if (nativeGlass) Object.assign(opts, { vibrancy: 'hud', visualEffectState: 'active', transparent: true });
  else Object.assign(opts, { backgroundColor: panelColor() });
  const win = new BrowserWindow(opts);
  win.setAlwaysOnTop(true, 'floating');
  win.on('resized', () => { const [width, height] = win.getSize(); config.answerSize = { width, height }; saveConfig(); });
  win.loadFile(path.join(__dirname, 'renderer', 'answer.html'), { query: { glass: nativeGlass ? 'native' : 'frozen' } });
  const A = { id: win.webContents.id, win, session: null, pinned: false, fadeTimer: null };
  A.ready = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  const sendBounds = () => { if (!win.isDestroyed()) win.webContents.send('answer:bounds', win.getBounds()); };
  win.on('move', sendBounds);
  win.on('resize', sendBounds);
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); closeAnswer(A); } });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  answers.set(A.id, A);
  return A;
}

function acquireAnswer() {
  const free = [...answers.values()].filter((a) => !a.pinned && !a.win.isDestroyed());
  const A = free.find((a) => a.win.isVisible()) || free[0] || createAnswer();
  endSession(A);
  A.pinned = false;
  return A;
}

const answerOf = (sender) => answers.get(sender.id);
const send = (A, ch, data) => { if (A && !A.win.isDestroyed()) A.win.webContents.send(ch, data); };

function placeAnswer(A, rect, displayId) {
  const display = screen.getAllDisplays().find((d) => d.id === displayId) || screen.getPrimaryDisplay();
  const wa = display.workArea;
  const [w, h] = A.win.getSize();
  const gap = 14;
  let x = rect.x + rect.width + gap;
  if (x + w > wa.x + wa.width) x = rect.x - w - gap;
  if (x < wa.x) x = Math.min(wa.x + wa.width - w - gap, Math.max(wa.x + gap, rect.x + rect.width - w));
  let y = Math.min(Math.max(rect.y, wa.y + gap), wa.y + wa.height - h - gap);
  for (const other of answers.values()) {
    if (other === A || !other.win.isVisible()) continue;
    const b = other.win.getBounds();
    if (Math.abs(b.x - x) < 30 && Math.abs(b.y - y) < 30) { x += 28; y += 28; }
  }
  A.win.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });
}

function fade(A, target) {
  if (!A || A.win.isDestroyed()) return;
  clearInterval(A.fadeTimer);
  const start = A.win.getOpacity();
  let i = 0;
  A.fadeTimer = setInterval(() => {
    i++;
    if (A.win.isDestroyed()) return clearInterval(A.fadeTimer);
    A.win.setOpacity(start + (target - start) * (i / 10));
    if (i >= 10) clearInterval(A.fadeTimer);
  }, 16);
}

function endSession(A) {
  A.session?.stop();
  A.session?.cc?.stop();
  A.session = null;
}

function closeAnswer(A) {
  endSession(A);
  A.pinned = false;
  if (A.win.isDestroyed()) return;
  const spares = [...answers.values()].filter((a) => a !== A && !a.win.isDestroyed() && !a.pinned && !a.win.isVisible());
  if (spares.length) {
    answers.delete(A.id);
    A.win.destroy();
  } else {
    send(A, 'answer:reset');
    A.win.hide();
  }
}

async function openAnswer({ image, question, model, rect, displayId, backdrop, turns, historyId }) {
  const A = acquireAnswer();
  await A.ready;
  if (A.win.isDestroyed()) return null;
  const session = new Conversation({
    image, question, model, turns, historyId, startStream, save: saveTurn,
    emit: (ch, data) => { if (A.session === session) send(A, ch, data); },
  });
  A.session = session;
  const { width, height } = { ...ANSWER_SIZE, ...config.answerSize };
  const area = screen.getAllDisplays().find((d) => d.id === displayId)?.workArea || screen.getPrimaryDisplay().workArea;
  A.win.setSize(Math.min(width, area.width - 40), Math.min(height, area.height - 40));
  if (rect) placeAnswer(A, rect, displayId);
  else A.win.center();
  A.win.setOpacity(config.opacity);
  send(A, 'answer:open', {
    image, question, model, opacity: config.opacity, backdrop: backdrop || null, bounds: A.win.getBounds(),
    turns: turns || null, historyOn: !!config.history,
  });
  A.win.showInactive();
  return A;
}

// ---------- replies ----------

function streamApi(s, h) {
  const key = getApiKey();
  if (!key) { h.error('Add your Claude API key in the dashboard to get answers.', { needsKey: true }); return null; }
  const stream = new Anthropic({ apiKey: key }).messages.stream({
    model: wantModel(s.model), max_tokens: MAX_TOKENS, system: SYSTEM_PROMPT, messages: s.messages,
  });
  stream.on('text', h.text);
  stream.finalMessage().then((m) => {
    if (m.stop_reason === 'refusal') h.error('Claude declined to answer this one.');
    else h.done({ truncated: m.stop_reason === 'max_tokens' });
  }).catch((err) => {
    if (err instanceof Anthropic.APIUserAbortError) h.aborted();
    else h.error(friendlyError(err));
  });
  return stream;
}

function streamClaudeCode(s, h) {
  const bin = claudeBin();
  if (!bin) {
    h.error('Claude Code was not found on this computer. Install the Claude desktop app, or switch to an API key in the dashboard.', { needsKey: true });
    return null;
  }
  const model = wantModel(s.model);
  if (s.cc?.model !== model) {
    s.cc?.stop();
    s.cc = takeWarm(model) || newClaudeSession(bin, model);
    s.ccKnows = false;
  }
  const { cc } = s;
  const content = s.ccKnows && cc.alive() ? s.last.content : s.contentForNewProcess();
  s.ccKnows = false;
  cc.ask(content, {
    text: h.text,
    done: () => { s.ccKnows = true; h.done(); },
    error: (message) => {
      if (needsLogin(message)) { forgetLogin(); h.error('Sign in to your Claude account to get answers.', { needsLogin: true }); return; }
      h.error(String(message).split('\n')[0].slice(0, 220));
    },
    aborted: h.aborted,
  });
  return { abort: () => cc.stop() };
}

const startStream = (s, h) => (config.backend === 'api' ? streamApi(s, h) : streamClaudeCode(s, h));

function saveTurn(s, turn) {
  if (!config.history) return;
  try {
    if (!s.historyId) s.historyId = history.create({ image: s.image, question: s.question, model: turn.model, backend: config.backend }).id;
    history.addTurn(s.historyId, turn);
  } catch (err) { logLine(`history could not be saved: ${err.message}`); }
  dashboardChanged(s.historyId);
}

function friendlyError(err) {
  const status = err?.status;
  if (status === 401) return 'Your API key was rejected. Check it in the dashboard.';
  if (status === 429) return 'Rate limited by the API. Wait a moment, then retry.';
  if (status === 529 || status === 503) return 'Claude is overloaded right now. Retry in a few seconds.';
  if (err?.name === 'APIConnectionError' || /ENOTFOUND|ECONNREFUSED|network|fetch failed/i.test(err?.message || '')) return 'You appear to be offline. Check your connection and retry.';
  return err?.message ? String(err.message).slice(0, 200) : 'Something went wrong.';
}

// ---------- dashboard ----------

function dashboardChanged(id = null) {
  if (dashWin && !dashWin.isDestroyed()) dashWin.webContents.send('dash:changed', id);
}

function openDashboard(tab = 'home') {
  if (dashWin && !dashWin.isDestroyed()) {
    dashWin.webContents.send('dash:tab', tab);
    dashWin.show(); dashWin.focus();
    return;
  }
  const opts = {
    width: 1040, height: 700, minWidth: 820, minHeight: 560, frame: false, show: false,
    title: 'Encircle', webPreferences: { preload },
  };
  if (nativeGlass) Object.assign(opts, { vibrancy: 'under-window', transparent: true });
  else Object.assign(opts, { backgroundColor: panelColor() });
  dashWin = new BrowserWindow(opts);
  dashWin.loadFile(path.join(__dirname, 'renderer', 'dashboard.html'), { query: { tab } });
  dashWin.once('ready-to-show', () => { dashWin.center(); dashWin.show(); });
  dashWin.on('closed', () => {
    dashWin = null;
    if (!app.isQuitting && !globalShortcut.isRegistered(config.shortcut)) registerShortcut({ quiet: true });
  });
  dashWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  dashWin.webContents.on('will-navigate', (e) => e.preventDefault());
}

async function settingsSnapshot() {
  const bin = claudeBin();
  const loggedIn = !!bin && await isLoggedIn(bin, config.claudeArgs);
  return {
    backend: config.backend, claudeFound: !!bin, claudeLoggedIn: loggedIn,
    hasKey: !!getApiKey(), keyFromEnv: !config.apiKeyEnc && !!process.env.ANTHROPIC_API_KEY,
    shortcut: config.shortcut, model: config.model, openAtLogin: !!config.openAtLogin,
    history: !!config.history, objects: !!config.objects, opacity: config.opacity, platform: process.platform,
  };
}

// ---------- IPC ----------

function registerIpc() {
  ipcMain.on('overlay:cancel', hideOverlays);
  ipcMain.on('overlay:ready', (_e, displayId) => readyWaiters.get(displayId)?.());
  ipcMain.on('overlay:selecting', (e) => {
    for (const { win } of overlays.values()) {
      if (win.webContents !== e.sender && !win.isDestroyed()) win.webContents.send('overlay:clear-selection');
    }
  });
  ipcMain.handle('overlay:elements', async (e, hwnd) => {
    const entry = [...overlays.values()].find((o) => o.win.webContents === e.sender);
    if (!entry) return [];
    if (!elementCache.has(hwnd)) elementCache.set(hwnd, uia.elements(hwnd));
    const list = await elementCache.get(hwnd);
    return list.map((el) => ({ kind: el.kind, name: el.name, ...localRect(el, entry.display) }));
  });

  ipcMain.on('overlay:submit', (_e, payload) => {
    const { image, question, model, rect, displayId } = payload;
    const backdrop = captures.get(displayId) || null;
    hideOverlays();
    if (MODELS[model]) { config.model = model; saveConfig(); }
    openAnswer({ image, question, model, rect, displayId, backdrop }).then((A) => A?.session.run());
  });

  ipcMain.on('answer:followup', (e, payload) => answerOf(e.sender)?.session?.followUp(payload?.text, payload?.images));
  ipcMain.on('answer:brief', (e) => answerOf(e.sender)?.session?.brief());
  ipcMain.on('answer:retry', (e) => answerOf(e.sender)?.session?.retry());
  ipcMain.on('answer:stop', (e) => answerOf(e.sender)?.session?.stop());
  ipcMain.on('answer:close', (e) => { const A = answerOf(e.sender); if (A) closeAnswer(A); });
  ipcMain.on('answer:model', (e, model) => {
    const A = answerOf(e.sender);
    if (A?.session && MODELS[model]) { A.session.model = model; config.model = model; saveConfig(); }
  });
  ipcMain.on('answer:pin', (e, pinned) => {
    const A = answerOf(e.sender);
    if (!A) return;
    A.pinned = !!pinned;
    A.win.setAlwaysOnTop(true, A.pinned ? 'pop-up-menu' : 'floating');
    fade(A, config.opacity);
  });
  ipcMain.on('answer:opacity', (e, v) => {
    config.opacity = settings.clampOpacity(v);
    saveConfig();
    const A = answerOf(e.sender);
    if (A && !A.win.isDestroyed()) { clearInterval(A.fadeTimer); A.win.setOpacity(config.opacity); }
  });
  ipcMain.on('answer:idle', (e) => { const A = answerOf(e.sender); if (A?.session && !A.pinned) fade(A, 0.12); });
  ipcMain.on('answer:active', (e) => { const A = answerOf(e.sender); if (A) fade(A, config.opacity); });
  ipcMain.on('answer:capture', () => startCapture());
  ipcMain.on('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
  ipcMain.on('dashboard:open', (_e, tab) => openDashboard(tab || 'home'));
  ipcMain.on('settings:open', () => openDashboard('settings'));
  ipcMain.on('claude:login', () => { const bin = claudeBin(); if (bin) { forgetLogin(); openLogin(bin); } });
  ipcMain.on('open:console', () => shell.openExternal('https://console.anthropic.com/settings/keys'));

  ipcMain.handle('answer:save', async (e, markdown) => {
    const A = answerOf(e.sender);
    if (!A) return { ok: false };
    const image = A.session?.image;
    const now = new Date();
    const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().replace(/[:T]/g, '-').slice(0, 19);
    try {
      const res = await dialog.showSaveDialog(A.win, {
        title: 'Save answer as note', defaultPath: path.join(config.notesDir || app.getPath('documents'), `encircle-${stamp}.md`),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false };
      const { dir, name } = path.parse(res.filePath);
      let body = markdown;
      if (image) {
        fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.split(',')[1], 'base64'));
        body = `![capture](<${name}.png>)\n\n${markdown}`;
      }
      fs.writeFileSync(res.filePath, body);
      config.notesDir = dir; saveConfig();
      return { ok: true };
    } catch (err) {
      logLine(`note could not be saved: ${err.message}`);
      return { ok: false, error: 'The note could not be saved there. Try another folder.' };
    }
  });

  ipcMain.handle('settings:get', () => settingsSnapshot());
  ipcMain.on('settings:recording', (_e, on) => { if (on) globalShortcut.unregisterAll(); else registerShortcut({ quiet: true }); });
  ipcMain.handle('settings:save', (_e, s) => {
    try {
      // The shortcut is the only part that can be refused, so it goes first: either everything is saved or nothing is.
      const prev = config.shortcut;
      if (s.shortcut && s.shortcut !== prev) {
        if (!settings.isUsableShortcut(s.shortcut)) return { ok: false, error: 'A shortcut needs Ctrl, Alt or the Windows key.' };
        config.shortcut = s.shortcut;
        if (!registerShortcut({ quiet: true })) {
          config.shortcut = prev;
          registerShortcut({ quiet: true });
          return { ok: false, error: `${prettyShortcut(s.shortcut)} could not be registered. Another app is using it.` };
        }
      }
      if (typeof s.apiKey === 'string' && s.apiKey.trim()) setApiKey(s.apiKey.trim());
      if (s.clearKey) setApiKey('');
      if (MODELS[s.model]) config.model = s.model;
      if (s.backend === 'api' || s.backend === 'claude') config.backend = s.backend;
      for (const k of ['openAtLogin', 'history', 'objects']) if (typeof s[k] === 'boolean') config[k] = s[k];
      if (typeof s.opacity === 'number') config.opacity = settings.clampOpacity(s.opacity);
      if (config.backend === 'api') dropWarm();
      saveConfig(); applyLoginItem(); updateTray();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('settings:test-key', async (_e, key) => {
    try {
      await new Anthropic({ apiKey: key || getApiKey() }).messages.create({ model: MODELS.fast, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: friendlyError(err) };
    }
  });

  ipcMain.handle('dash:data', async () => ({ settings: await settingsSnapshot(), stats: history.stats(), list: history.list() }));
  ipcMain.handle('dash:entry', (_e, id) => history.get(id));
  ipcMain.handle('dash:delete', (_e, id) => { history.remove(id); return true; });
  ipcMain.handle('dash:favorite', (_e, id) => history.toggleFavorite(id));
  ipcMain.handle('dash:clear', () => { history.clear(); return true; });
  ipcMain.handle('dash:reopen', async (_e, id) => {
    const e = history.get(id);
    if (!e?.image) return false;
    return !!await openAnswer({ image: e.image, question: e.question, model: e.model, turns: e.turns, historyId: e.id });
  });
  ipcMain.on('dash:capture', () => {
    if (dashWin && !dashWin.isDestroyed()) dashWin.minimize();
    setTimeout(startCapture, 250);
  });
  ipcMain.on('dash:close', () => dashWin?.close());
  ipcMain.on('dash:minimize', () => dashWin?.minimize());
}

async function isConnected() {
  if (config.backend === 'api') return !!getApiKey();
  const bin = claudeBin();
  return !!bin && isLoggedIn(bin, config.claudeArgs);
}

function start() {
  logLine(`started pid=${process.pid} argv=${process.argv.slice(1).join(' ')}`);
  powerMonitor.on('resume', () => { logLine('resumed from sleep'); registerShortcut(); });
  powerMonitor.on('unlock-screen', () => { if (!globalShortcut.isRegistered(config.shortcut)) registerShortcut(); });
  app.on('render-process-gone', (_ev, wc, details) => logLine(`renderer gone: ${details.reason} ${wc.getURL().split('/').pop()}`));
  app.on('child-process-gone', (_ev, details) => logLine(`child gone: ${details.type} ${details.reason}`));
  if (process.platform === 'darwin') app.dock?.hide();
  app.setAppUserModelId(APP_ID);
  if (!testDataDir) {
    const moved = copyOldData({ from: path.join(app.getPath('appData'), 'Grab'), to: app.getPath('userData'), log: logLine });
    if (moved) app.setLoginItemSettings({ openAtLogin: false, name: 'grab' });
  }
  config = settings.loadConfig(configPath(), logLine);
  history = createHistory({ dataDir: app.getPath('userData'), makeThumb, onProblem: logLine });
  applyLoginItem();
  registerIpc();
  syncOverlays();
  createAnswer();
  if (config.objects) uia.start();
  tray = new Tray(trayIcon());
  tray.on('click', () => openDashboard('home'));
  registerShortcut();
  screen.on('display-added', syncOverlays);
  screen.on('display-removed', syncOverlays);
  screen.on('display-metrics-changed', syncOverlays);
  nativeTheme.on('updated', () => {
    if (nativeGlass) return;
    for (const w of [dashWin, ...[...answers.values()].map((a) => a.win)]) if (w && !w.isDestroyed()) w.setBackgroundColor(panelColor());
  });
  isConnected().then((ok) => { if (!ok) openDashboard('settings'); });
}

// quit() only asks Electron to quit; code after it still runs. So a second copy must not reach start().
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_e, argv) => { if (!argv.includes('--background')) openDashboard('home'); });
  app.on('window-all-closed', () => { /* keep running in the tray */ });
  app.on('before-quit', () => {
    app.isQuitting = true;
    for (const A of answers.values()) endSession(A);
    dropWarm();
    uia.stop();
  });
  app.on('will-quit', () => { logLine('quitting'); globalShortcut.unregisterAll(); });
  app.whenReady().then(start);
} else {
  app.quit();
}
