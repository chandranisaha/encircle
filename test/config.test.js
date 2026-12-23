const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { DEFAULTS, loadConfig, saveConfig, clampOpacity, isUsableShortcut } = require('../src/config');
const { tempDir } = require('./helpers');

test('starts with the defaults', (t) => {
  assert.deepStrictEqual(loadConfig(path.join(tempDir(t), 'config.json')), DEFAULTS);
});

test('keeps saved values, including ones it does not know', (t) => {
  const file = path.join(tempDir(t), 'config.json');
  saveConfig(file, { ...DEFAULTS, model: 'smart', history: false, notesDir: 'D:\\notes' });
  const c = loadConfig(file);
  assert.strictEqual(c.model, 'smart');
  assert.strictEqual(c.history, false);
  assert.strictEqual(c.notesDir, 'D:\\notes');
});

test('replaces invalid values with defaults', (t) => {
  const file = path.join(tempDir(t), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ model: 'x', backend: 1, shortcut: '', history: 'yes', opacity: 0 }));
  assert.deepStrictEqual(loadConfig(file), DEFAULTS);
});

test('refuses shortcuts that would block typing', () => {
  for (const s of ['Control+Q', 'Alt+Shift+F9', 'Super+Space']) assert.ok(isUsableShortcut(s), s);
  for (const s of ['Q', 'Shift+A', 'Control', 'Control+', 'Control+;x', null]) assert.ok(!isUsableShortcut(s), String(s));
});

test('keeps opacity readable', () => {
  assert.strictEqual(clampOpacity(0.1), 0.4);
  assert.strictEqual(clampOpacity(5), 1);
  assert.strictEqual(clampOpacity('nope'), 1);
});
