const test = require('node:test');
const assert = require('node:assert');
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
