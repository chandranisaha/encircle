const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ClaudeCodeSession, findClaude } = require('../src/claude-code');
const { tempDir } = require('./helpers');

const fake = path.join(__dirname, 'fake-claude.js');

function session(t) {
  let s = null;
  const procs = [];
  // Cleanup runs in the order it is registered: the process has to let go of the folder before it is deleted.
  t.after(async () => {
    s.stop();
    await Promise.all(procs.filter((p) => p.exitCode === null && p.signalCode === null).map((p) => new Promise((resolve) => { p.once('exit', resolve); })));
  });
  // Node plays the part of claude.exe, with the fake script put before the real arguments.
  s = new ClaudeCodeSession({ bin: process.execPath, binArgs: [fake], model: 'm', system: 's', cwd: tempDir(t) });
  const start = s.start.bind(s);
  s.start = () => { start(); procs.push(s.proc); };
  return s;
}

function ask(s, text, onText) {
  return new Promise((resolve) => {
    let out = '';
    s.ask([{ type: 'text', text }], {
      text: (d) => { out += d; onText?.(); },
      done: () => resolve({ end: 'done', out }),
      error: (message) => resolve({ end: 'error', out, message }),
      aborted: () => resolve({ end: 'aborted', out }),
    });
  });
}

test('streams answers, keeping one process for the conversation', async (t) => {
  const s = session(t);
  assert.deepStrictEqual(await ask(s, 'héllo ✓'), { end: 'done', out: 'You said: héllo ✓' });
  const { pid } = s.proc;
  assert.strictEqual((await ask(s, 'again')).out, 'You said: again');
  assert.strictEqual(s.proc.pid, pid);
});

test('reports errors and crashes, then works again', async (t) => {
  const s = session(t);
  assert.strictEqual((await ask(s, 'please fail')).message, 'Not logged in');
  const crash = await ask(s, 'please crash');
  assert.deepStrictEqual([crash.end, crash.message], ['error', 'it broke']);
  assert.strictEqual((await ask(s, 'back')).end, 'done');
});

test('stopping mid-answer keeps the text so far', async (t) => {
  const s = session(t);
  assert.deepStrictEqual(await ask(s, 'please hang', () => s.stop()), { end: 'aborted', out: 'You said: ' });
  assert.strictEqual(s.alive(), false);
});

test('prefers the configured program and remembers the one it found', (t) => {
  const file = path.join(tempDir(t), 'claude.exe');
  fs.writeFileSync(file, '');
  assert.strictEqual(findClaude(file), file);
  assert.strictEqual(findClaude(), findClaude());
});
