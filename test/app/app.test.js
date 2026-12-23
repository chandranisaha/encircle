const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { launch, until, capture } = require('./launch');

test('a second copy hands over to the first one', async (t) => {
  const g = await launch(t);
  await until(() => g.log().includes('registered'), 'the shortcut');
  assert.deepStrictEqual(await g.visible(), []);
  assert.strictEqual(await g.secondCopy('--background'), 0);
  assert.deepStrictEqual(await g.visible(), [], 'a background start must not open anything');
  assert.strictEqual(await g.secondCopy(), 0);
  await until(async () => (await g.visible()).includes('dashboard'), 'the dashboard');
  assert.strictEqual(g.log().match(/started pid/g).length, 1);
  assert.ok(!g.log().includes('FAILED'));
});

test('ask, follow up, quit, and find it all in the history', async (t) => {
  const g = await launch(t);
  await g.secondCopy();
  const answer = await capture(g, 'What is this shape?');
  const last = answer.locator('.turn').last().locator('.md');
  await until(async () => (await last.innerText()).includes('You said: What is this shape?'), 'the answer');
  await answer.fill('#follow', 'And this one?');
  await answer.keyboard.press('Enter');
  await until(async () => (await last.innerText()).includes('And this one?'), 'the follow-up');
  await until(() => g.saved('history.json')[0].turns.length === 2, 'the history');

  await answer.fill('#follow', 'please hang');
  await answer.keyboard.press('Enter');
  await until(async () => (await last.innerText()).includes('You said:'), 'a half-finished answer');
  const closed = g.app.waitForEvent('close');
  await g.app.evaluate(({ app }) => { app.quit(); });
  await closed;
  assert.ok(g.log().includes('quitting'));
  assert.deepStrictEqual(g.saved('history.json')[0].turns.map((x) => x.a), ['You said: What is this shape?', 'You said: And this one?', 'You said: ']);
});

test('opens settings when nobody is signed in', async (t) => {
  const g = await launch(t, { env: { FAKE_LOGGED_OUT: '1' } });
  const dash = await g.page('dashboard');
  await until(async () => (await dash.innerText('#setConn')).includes('Not signed in'), 'the sign-in prompt');
  assert.ok(await dash.isVisible('#signin'));
});

test('settings: unsaved changes stay, refused shortcuts change nothing', async (t) => {
  const g = await launch(t);
  await g.secondCopy();
  const dash = await g.page('dashboard');
  await dash.click('[data-tab=settings]');
  await dash.click('[data-model=smart]');
  const answer = await capture(g, 'hello');
  await until(async () => (await dash.innerText('#navCount')) === '1', 'the dashboard to refresh');
  assert.match(await dash.getAttribute('[data-model=smart]', 'class'), /active/);
  await answer.click('#close');

  const registered = () => g.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+F9'));
  await dash.click('#shortcut');
  await until(async () => !await registered(), 'the shortcut to pause while recording');
  await dash.keyboard.press('Shift+A');
  assert.strictEqual(await dash.innerText('#shortcut'), 'Press keys...');
  await dash.keyboard.press('Escape');
  await until(registered, 'the shortcut to come back');

  const refused = await dash.evaluate(() => window.encircle.invoke('settings:save', { shortcut: 'Shift+A', history: false }));
  assert.strictEqual(refused.ok, false);
  assert.strictEqual((await dash.evaluate(() => window.encircle.invoke('settings:get'))).history, true);

  await dash.click('#saveBtn');
  await until(() => g.saved('config.json').model === 'smart', 'the settings file');
  assert.ok(await dash.isDisabled('#saveBtn'));
});

test('settings: an API key can be saved and removed', async (t) => {
  const g = await launch(t, { env: { ANTHROPIC_API_KEY: '' } });
  await g.secondCopy();
  const dash = await g.page('dashboard');
  await dash.click('[data-tab=settings]');
  await dash.click('[data-backend=api]');
  assert.ok(await dash.isHidden('#clearkey'));
  await dash.fill('#key', 'test-key-not-real');
  await dash.click('#saveBtn');
  await dash.waitForSelector('#clearkey:not([hidden])');
  assert.ok(!JSON.stringify(g.saved('config.json')).includes('test-key'), 'the key must not be stored as plain text');
  await dash.click('#clearkey');
  await until(() => !g.saved('config.json').apiKeyEnc, 'the key to go');
});

test('history: search follow-ups, open links, continue, missing pictures', async (t) => {
  const g = await launch(t);
  await g.secondCopy();
  const answer = await capture(g, 'first question');
  await until(() => fs.existsSync(path.join(g.dir, 'history.json')), 'the first answer');
  await answer.fill('#follow', 'please format this');
  await answer.keyboard.press('Enter');
  await until(() => g.saved('history.json')[0].turns.length === 2, 'the follow-up');
  await answer.click('#close');

  const dash = await g.page('dashboard');
  await dash.click('[data-tab=history]');
  await dash.fill('#q', 'const answer');
  await dash.click('.hitem');
  assert.ok(await dash.locator('#histDetail .katex').count());
  await g.app.evaluate(({ shell }) => { global.opened = []; shell.openExternal = async (u) => { global.opened.push(u); }; });
  await dash.click('#histDetail a[href]');
  await until(async () => (await g.app.evaluate(() => global.opened)).includes('https://example.com/docs'), 'the link to open');

  await dash.click('[data-act=reopen]');
  await until(async () => (await g.visible()).includes('answer'), 'the conversation to reopen');
  assert.strictEqual(await (await g.page('answer')).locator('.turn').count(), 2);

  const { id } = g.saved('history.json')[0];
  fs.rmSync(path.join(g.dir, 'history', `${id}.png`));
  await dash.fill('#q', 'nothing like this');
  await dash.fill('#q', '');
  await dash.click('.hitem');
  await dash.waitForSelector('[data-act=reopen]:disabled');
});

test('cancelling a capture closes it and sends nothing', async (t) => {
  const g = await launch(t);
  await g.secondCopy();
  await (await g.page('dashboard')).evaluate(() => window.encircle.send('dash:capture'));
  await until(async () => (await g.visible()).includes('overlay'), 'the capture screen');
  await (await g.page('overlay')).keyboard.press('Escape');
  await until(async () => !(await g.visible()).includes('overlay'), 'the capture screen to close');
  assert.ok(!(await g.visible()).includes('answer'));
  assert.ok(!fs.existsSync(path.join(g.dir, 'history.json')));
});
