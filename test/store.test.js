const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('../src/store');
const { tempDir } = require('./helpers');

test('returns the fallback when nothing has been saved', (t) => {
  assert.deepStrictEqual(readJson(path.join(tempDir(t), 'a.json'), []), []);
});

test('saves, and keeps the previous version as a backup', (t) => {
  const file = path.join(tempDir(t), 'sub', 'a.json');
  writeJson(file, [1]);
  writeJson(file, [1, 2]);
  assert.deepStrictEqual(readJson(file, null), [1, 2]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), [1]);
  assert.ok(!fs.existsSync(`${file}.tmp`));
});

for (const [name, damage] of [['cut off', '[1, 2'], ['empty', ''], ['wrong type', '{}']]) {
  test(`restores the backup when the file is ${name}`, (t) => {
    const file = path.join(tempDir(t), 'a.json');
    const problems = [];
    writeJson(file, [1]);
    writeJson(file, [1, 2]);
    fs.writeFileSync(file, damage);
    assert.deepStrictEqual(readJson(file, [], { isValid: Array.isArray, onProblem: (m) => problems.push(m) }), [1]);
    assert.strictEqual(problems.length, 2);
    writeJson(file, [1, 3]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), [1], 'a damaged file must not replace the good backup');
  });
}

test('restores the backup when a crash happened between the two renames', (t) => {
  const file = path.join(tempDir(t), 'a.json');
  writeJson(file, [1]);
  writeJson(file, [1, 2]);
  fs.rmSync(file);
  assert.deepStrictEqual(readJson(file, []), [1]);
});

test('leaves no older copy behind when asked not to', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'a.json');
  writeJson(file, ['secret']);
  writeJson(file, ['secret', 'more']);
  writeJson(file, [], { backup: false });
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.json']);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '[]');
});
