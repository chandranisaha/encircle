const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { _electron } = require('playwright-core');
const electronPath = require('electron');
const { tempDir } = require('../helpers');

const root = path.resolve(__dirname, '..', '..');
const fakeScreen = path.join(root, 'build', 'icon.png');

// Starts the real app against a throwaway data folder, the fake Claude and a fake screen.
async function launch(t, { config = {}, env = {}, dataDir } = {}) {
  let app = null;
  t.after(() => app?.close().catch(() => {}));
  const dir = dataDir || tempDir(t);
  const file = path.join(dir, 'config.json');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({
      shortcut: 'Control+Alt+Shift+F9', objects: false, claudePath: process.execPath, claudeArgs: [path.join(root, 'test', 'fake-claude.js')], ...config,
    }));
  }
  const fullEnv = { ...process.env, ENCIRCLE_DATA_DIR: dir, ENCIRCLE_FAKE_SCREEN: fakeScreen, ...env };
  delete fullEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronPath, args: [root, '--background'], env: fullEnv, timeout: 30000 });

  const page = async (name) => {
    const isIt = (p) => p.url().includes(`${name}.html`);
    return app.windows().find(isIt) || app.waitForEvent('window', { predicate: isIt, timeout: 10000 });
  };
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible())
    .map((w) => w.webContents.getURL().split('/').pop().replace(/\.html.*/, '')).sort());
  const log = () => fs.readFileSync(path.join(dir, 'encircle.log'), 'utf8');
  const secondCopy = (...args) => new Promise((resolve) => {
    const p = spawn(electronPath, [root, ...args], { env: fullEnv, stdio: 'ignore' });
    p.on('exit', resolve);
  });
  const restoreDashboard = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('dashboard.html'))?.restore());
  const saved = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  return { app, dir, page, visible, log, secondCopy, saved, restoreDashboard };
}

async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 50); });
  }
}

// Selects a box on the frozen screen and asks a question. Returns the answer window.
async function capture({ page, visible, restoreDashboard }, question) {
  await (await page('dashboard')).evaluate(() => window.encircle.send('dash:capture'));
  await until(async () => (await visible()).includes('overlay'), 'the capture screen');
  const overlay = await page('overlay');
  await overlay.mouse.move(200, 200);
  await overlay.mouse.down();
  await overlay.mouse.move(400, 330, { steps: 6 });
  await overlay.mouse.up();
  await overlay.fill('#q', question);
  await overlay.keyboard.press('Enter');
  await until(async () => (await visible()).includes('answer'), 'the answer window');
  // A capture minimises the dashboard, and Windows slows minimised windows down.
  await restoreDashboard();
  return page('answer');
}

module.exports = { launch, until, capture };
