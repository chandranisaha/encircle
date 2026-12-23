const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createHistory } = require('../src/history');
const { tempDir } = require('./helpers');

const image = `data:image/png;base64,${Buffer.from('png bytes').toString('base64')}`;
const makeThumb = () => ({ thumb: 'data:image/jpeg;base64,AA==', width: 10, height: 5 });
const open = (dataDir, extra) => createHistory({ dataDir, makeThumb, ...extra });
const add = (h, question = 'What is this?', model = 'fast') => {
  const { id } = h.create({ image, question, model, backend: 'claude' });
  h.addTurn(id, { q: question, a: 'An answer', firstMs: 900, ms: 1200, model, ts: Date.now() });
  return id;
};

test('an answer is on disk as soon as it is added', (t) => {
  const dir = tempDir(t);
  const id = add(open(dir));
  const again = open(dir).get(id);
  assert.strictEqual(again.turns[0].a, 'An answer');
  assert.strictEqual(again.image, image);
});

test('survives a damaged history file', (t) => {
  const dir = tempDir(t);
  const h = open(dir);
  const id = add(h);
  add(h);
  fs.writeFileSync(path.join(dir, 'history.json'), '[{"id":');
  assert.ok(open(dir).get(id));
});

test('deleting removes the text and the picture from disk', (t) => {
  const dir = tempDir(t);
  const h = open(dir);
  const id = add(h, 'private question');
  add(h, 'other');
  h.remove(id);
  assert.strictEqual(h.list().length, 1);
  assert.ok(!fs.existsSync(path.join(dir, 'history', `${id}.png`)));
  for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('history.json'))) {
    assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('private question'));
  }
  h.clear();
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'history')), []);
});

test('drops the oldest entries and their pictures over the limit', (t) => {
  const dir = tempDir(t);
  const h = open(dir, { max: 2 });
  const first = add(h);
  add(h);
  add(h);
  assert.strictEqual(h.list().length, 2);
  assert.strictEqual(h.get(first), null);
  assert.strictEqual(fs.readdirSync(path.join(dir, 'history')).length, 2);
});

test('stars and counts', (t) => {
  const h = open(tempDir(t));
  const id = add(h);
  add(h, 'q', 'smart');
  h.addTurn(id, { q: 'more', a: 'b', firstMs: 100 });
  assert.strictEqual(h.toggleFavorite(id), true);
  assert.strictEqual(h.toggleFavorite('missing'), false);
  const s = h.stats();
  assert.deepStrictEqual([s.total, s.today, s.week, s.followups, s.fast, s.smart, s.medianFirstMs], [2, 2, 2, 1, 1, 1, 900]);
  assert.strictEqual(s.days.length, 7);
  assert.strictEqual(s.days[6].count, 2);
});
