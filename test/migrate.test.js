const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { copyOldData } = require('../src/migrate');
const { tempDir } = require('./helpers');

function oldFolder(t) {
  const from = path.join(tempDir(t), 'Grab');
  fs.mkdirSync(path.join(from, 'history'), { recursive: true });
  fs.writeFileSync(path.join(from, 'config.json'), JSON.stringify({ model: 'smart', apiKeyEnc: 'xyz' }));
  fs.writeFileSync(path.join(from, 'history.json'), '[{"id":"a"}]');
  fs.writeFileSync(path.join(from, 'history', 'a.png'), 'png');
  return from;
}

test('copies settings, history and pictures, but not the key, and leaves the old folder alone', (t) => {
  const from = oldFolder(t);
  const to = path.join(tempDir(t), 'Encircle');
  assert.strictEqual(copyOldData({ from, to }), true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(to, 'config.json'), 'utf8')), { model: 'smart' });
  assert.strictEqual(fs.readFileSync(path.join(to, 'history', 'a.png'), 'utf8'), 'png');
  assert.deepStrictEqual(fs.readdirSync(from).sort(), ['config.json', 'history', 'history.json']);
});

test('never overwrites newer data', (t) => {
  const from = oldFolder(t);
  const to = tempDir(t);
  fs.writeFileSync(path.join(to, 'history.json'), '[]');
  assert.strictEqual(copyOldData({ from, to }), false);
  assert.strictEqual(fs.readFileSync(path.join(to, 'history.json'), 'utf8'), '[]');
});

test('does nothing on a fresh computer', (t) => {
  const dir = tempDir(t);
  assert.strictEqual(copyOldData({ from: path.join(dir, 'Grab'), to: path.join(dir, 'Encircle') }), false);
  assert.ok(!fs.existsSync(path.join(dir, 'Encircle')));
});
